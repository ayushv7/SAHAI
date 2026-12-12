from __future__ import annotations

import os
import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from saha_server.app import create_student_app, create_teacher_app
from saha_server.backup import backup_database, prune_old_audio, restore_database
from saha_server.config import Settings
from saha_server.db import CURRENT_SCHEMA_VERSION, Database
from saha_server.providers.diagram import OcrDiagramExtractor
from saha_server.providers.tutor import OllamaTutor
from saha_server.repository import Repository
from saha_server.schemas import QuizQuestion, UploadJobStatus
from saha_server.upload_jobs import UploadJobStore
from tests.conftest import CHAPTER_PDF, log_in_teacher, make_settings, upload_chapter


def test_production_env_refuses_simulated_providers(tmp_path: Path) -> None:
    unsafe = Settings(
        app_env="production",
        data_dir=tmp_path / "data",
        _env_file=None,
    )
    with pytest.raises(RuntimeError, match=r"Unsafe|Refusing"):
        create_student_app(unsafe)
    with pytest.raises(RuntimeError, match="SPEECH cannot be 'scripted'"):
        create_teacher_app(unsafe)


def test_production_env_allows_real_providers_without_simulated_fallback(tmp_path: Path) -> None:
    prod = Settings(
        app_env="production",
        speech="whisper",
        tutor="ollama",
        diagram="ocr",
        ocr_enabled=True,
        data_dir=tmp_path / "data",
        _env_file=None,
    )
    with (
        TestClient(create_student_app(prod)) as student,
        TestClient(create_teacher_app(prod)) as teacher,
    ):
        assert isinstance(student.app.state.tutor, OllamaTutor)
        assert student.app.state.tutor.fallback is None
        assert isinstance(student.app.state.diagrams, OcrDiagramExtractor)
        assert student.app.state.diagrams.fallback is None

        health = student.get("/api/health")
        assert health.status_code == 200
        assert health.json()["environment"] == "production"
        assert teacher.get("/api/teacher/health").json()["environment"] == "production"


def test_security_headers_correlation_id_and_cors(tmp_path: Path) -> None:
    settings = Settings(
        data_dir=tmp_path / "data",
        cors_origins="https://school.local",
        _env_file=None,
    )
    with TestClient(create_student_app(settings)) as student:
        res = student.get(
            "/api/health",
            headers={"X-Request-ID": "trace-abc-1234", "Origin": "https://school.local"},
        )
        assert res.status_code == 200
        assert res.headers["X-Request-ID"] == "trace-abc-1234"
        assert res.headers["X-Content-Type-Options"] == "nosniff"
        assert res.headers["X-Frame-Options"] == "SAMEORIGIN"
        assert res.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"
        assert res.headers.get("Access-Control-Allow-Origin") == "https://school.local"

        # Disallowed origin never receives CORS allow header.
        bad = student.get("/api/health", headers={"Origin": "https://evil.example"})
        assert "access-control-allow-origin" not in {k.lower(): v for k, v in bad.headers.items()}


def test_readiness_endpoints_report_truthful_diagnostics(
    student: TestClient, teacher: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    s_ready = student.get("/api/ready")
    assert s_ready.status_code == 200
    body = s_ready.json()
    assert body["database"] == {
        "ok": True,
        "schema_version": CURRENT_SCHEMA_VERSION,
        "integrity": "ok",
    }
    by_kind = {p["kind"]: p for p in body["providers"]}
    assert by_kind["speech"]["state"] == "simulated"
    assert by_kind["tutor"]["state"] == "simulated"
    assert by_kind["diagram"]["state"] == "simulated"
    assert "ocr" in by_kind

    t_ready = teacher.get("/api/teacher/ready")
    assert t_ready.status_code == 200
    assert t_ready.json()["database"]["ok"] is True

    monkeypatch.setattr(
        student.app.state.db,
        "health_check",
        lambda: (False, 0, "Corrupt test DB"),
    )
    failing = student.get("/api/ready")
    assert failing.status_code == 503
    assert failing.json()["status"] == "unavailable"


def test_backup_restore_and_audio_retention_prune(tmp_path: Path) -> None:
    settings = Settings(data_dir=tmp_path / "data", _env_file=None)
    with TestClient(create_teacher_app(settings)) as raw_t:
        teacher = log_in_teacher(raw_t)
        uploaded = upload_chapter(teacher, notes=False)
        cid = uploaded["id"]

    backup_file = tmp_path / "backups" / "snapshot.sqlite3"
    backed = backup_database(settings.database_path, backup_file)
    assert backed.integrity == "ok"
    assert backed.schema_version == CURRENT_SCHEMA_VERSION

    # Mutate live database, then restore cleanly from backup.
    with sqlite3.connect(settings.database_path) as conn:
        conn.execute("DELETE FROM chapters WHERE id = ?", (cid,))
    assert Repository(Database(settings.database_path)).chapter_detail(cid) is None

    restored = restore_database(backup_file, settings.database_path)
    assert restored.integrity == "ok"
    restored_detail = Repository(Database(settings.database_path)).chapter_detail(cid)
    assert restored_detail is not None
    assert restored_detail.title == "Electric circuits"

    # Corrupt backup must be refused before overwriting DB.
    bad_backup = tmp_path / "corrupt.sqlite3"
    bad_backup.write_bytes(b"not a sqlite database")
    with pytest.raises(sqlite3.DatabaseError):
        restore_database(bad_backup, settings.database_path)

    # Prune retained audio older than 3 days while keeping fresh audio.
    session_dir = settings.audio_dir / "session-1"
    session_dir.mkdir(parents=True, exist_ok=True)
    old_clip = session_dir / "old.wav"
    new_clip = session_dir / "new.wav"
    old_clip.write_bytes(b"RIFF")
    new_clip.write_bytes(b"RIFF")
    old_time = old_clip.stat().st_mtime - (10 * 86400)
    os.utime(old_clip, (old_time, old_time))
    removed = prune_old_audio(settings.audio_dir, older_than_days=3)
    assert removed == 1
    assert not old_clip.exists()
    assert new_clip.exists()


def test_persistent_upload_jobs_and_chapter_quizzes_survive_new_repo(tmp_path: Path) -> None:
    settings = Settings(data_dir=tmp_path / "data", _env_file=None)
    db = Database(settings.database_path)
    db.initialize()
    repo1 = Repository(db)
    store1 = UploadJobStore(repo=repo1)
    created = store1.create(total_pages=3, message="Reading 3 pages...")
    store1.update(created.job_id, status="processing", stage="ocr", current_page=2, ocr_pages=1)

    # New repository + new job store (simulating server restart) restores exact SQLite job state.
    repo2 = Repository(Database(settings.database_path))
    store2 = UploadJobStore(repo=repo2)
    restored: UploadJobStatus | None = store2.get(created.job_id)
    assert restored is not None
    assert restored.status == "processing"
    assert restored.stage == "ocr"
    assert restored.current_page == 2
    assert restored.ocr_pages == 1

    # Save & retrieve derived quiz in SQLite cleanly, then delete chapter cascading files.
    with TestClient(create_teacher_app(settings)) as raw_t:
        teacher = log_in_teacher(raw_t)
        cid = upload_chapter(teacher, notes=False)["id"]
    q = QuizQuestion(
        id="q-1",
        topic="Circuits",
        page=1,
        prompt="What is measured in amperes?",
        options=["Current", "Voltage", "Resistance", "Power"],
        answer_index=0,
        explanation="Electric current is measured in amperes.",
        origin="generated-local",
    )
    assert repo2.save_chapter_quiz(cid, [q], origin="generated-local", model_name="qwen2.5:3b")
    loaded = repo2.chapter_quiz(cid)
    assert loaded is not None
    assert loaded[0][0].prompt == q.prompt
    assert loaded[2] is False

    stored_names = repo2.delete_chapter(cid)
    assert stored_names is not None
    assert len(stored_names) == 1
    assert repo2.chapter_detail(cid) is None


def test_tutor_rate_limit_enforces_429(tmp_path: Path) -> None:
    settings = Settings(
        data_dir=tmp_path / "data",
        tutor_rate_limit_per_minute=2,
        _env_file=None,
    )
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw_t,
    ):
        teacher = log_in_teacher(raw_t)
        res = teacher.post(
            "/api/teacher/chapters",
            data={"subject": "Science", "title": "Circuits"},
            files={"pdf": ("c.pdf", CHAPTER_PDF.read_bytes(), "application/pdf")},
        )
        cid = res.json()["id"]
        assert (
            student.post(
                f"/api/chapters/{cid}/tutor/ask", json={"question": "Explain current"}
            ).status_code
            == 200
        )
        assert (
            student.post(
                f"/api/chapters/{cid}/tutor/ask", json={"question": "Explain Ohm's law"}
            ).status_code
            == 200
        )
        third = student.post(f"/api/chapters/{cid}/tutor/ask", json={"question": "Explain voltage"})
        assert third.status_code == 429
        assert "Retry-After" in third.headers


def test_errors_carry_code_and_logs_hold_no_learner_content(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    import json
    import logging

    from saha_server.observability import JsonFormatter

    learner_question = "my private question zebra-42"
    pin = "482913"
    caplog.set_level(logging.DEBUG)
    with (
        TestClient(create_student_app(make_settings(tmp_path))) as student,
        TestClient(create_teacher_app(make_settings(tmp_path))) as teacher,
    ):
        missing = student.get("/api/chapters/999")
        assert missing.status_code == 404
        assert set(missing.json()) == {"detail", "code"}
        assert missing.json()["code"] == "not_found"
        student.post("/api/chapters/1/tutor/ask", json={"question": learner_question})
        teacher.post("/api/teacher/auth/setup", json={"pin": pin})
        teacher.post("/api/teacher/auth/login", json={"pin": pin})

    text = "\n".join(JsonFormatter().format(r) for r in caplog.records)
    assert learner_question not in text
    assert pin not in text
    access = [json.loads(line) for line in text.splitlines() if " -> " in line]
    assert access
    assert all(entry["request_id"] != "-" for entry in access)


def test_production_allows_demo_providers_only_when_explicit(tmp_path: Path) -> None:
    demo = Settings(
        app_env="production",
        allow_demo_providers=True,
        data_dir=tmp_path / "data",
        _env_file=None,
    )
    with TestClient(create_student_app(demo)) as client:
        # Still labelled: every provider reports simulated, so the Demo badge shows.
        assert all(p["simulated"] for p in client.get("/api/health").json()["providers"])


def test_audio_is_not_kept_by_default_and_restart_fails_interrupted_jobs(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    assert settings.allow_audio_retention is False
    Database(settings.database_path).initialize()
    repo = Repository(Database(settings.database_path))
    jobs = UploadJobStore(repo=repo)
    running = jobs.create(total_pages=3)
    jobs.update(running.job_id, status="processing", stage="ocr")
    with TestClient(create_teacher_app(settings)):
        stored = repo.get_upload_job(running.job_id)
        assert stored is not None
        assert stored.status == "error"
        assert stored.error is not None
        assert "restarted" in stored.error


def test_deprecated_gemini_model_is_warned_about() -> None:
    from saha_server.config import gemini_model_warning

    old = Settings(diagram="gemini", gemini_model="gemini-2.5-flash", _env_file=None)
    assert gemini_model_warning(old) is not None
    assert gemini_model_warning(Settings(diagram="gemini", _env_file=None)) is None
