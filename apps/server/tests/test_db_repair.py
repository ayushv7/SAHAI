from __future__ import annotations

import hashlib
import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from saha_server.app import create_student_app, create_teacher_app
from saha_server.config import REPO_ROOT, SERVER_ROOT, Settings
from saha_server.db import CURRENT_SCHEMA_VERSION, Database, canonical_short_label
from tests.conftest import CHAPTER_PDF, log_in_teacher, make_settings


def _seed_broken_v6_database(db_path: Path) -> str:
    """Create the exact drifted v6 database schema observed on disk before repair."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    pdf_sha = hashlib.sha256(CHAPTER_PDF.read_bytes()).hexdigest()
    other_sha = "f" * 64
    conn = sqlite3.connect(db_path)
    try:
        conn.executescript(
            """
            PRAGMA journal_mode = WAL;
            CREATE TABLE chapters (
                id INTEGER PRIMARY KEY,
                subject TEXT NOT NULL,
                title TEXT NOT NULL,
                created_at TEXT NOT NULL,
                pdf_sha256 TEXT
            );
            CREATE TABLE files (
                id INTEGER PRIMARY KEY,
                chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
                kind TEXT NOT NULL CHECK (kind IN ('pdf', 'notes')),
                filename TEXT NOT NULL,
                stored_name TEXT NOT NULL,
                media_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL
            );
            CREATE TABLE sessions (
                id INTEGER PRIMARY KEY,
                chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
                status TEXT NOT NULL CHECK (status IN ('live', 'ended')),
                started_at TEXT NOT NULL,
                ended_at TEXT
            );
            CREATE TABLE chunks (
                id INTEGER PRIMARY KEY,
                chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
                source TEXT NOT NULL CHECK (source IN ('pdf', 'notes', 'transcript')),
                page INTEGER,
                session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
                position INTEGER NOT NULL,
                text TEXT NOT NULL
            );
            CREATE TABLE transcript_lines (
                session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                seq INTEGER NOT NULL,
                text TEXT NOT NULL,
                offset_ms INTEGER NOT NULL,
                corrected INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (session_id, seq)
            );
            CREATE TABLE quiz_attempts (
                id TEXT PRIMARY KEY,
                chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
                question_id TEXT NOT NULL,
                chosen_index INTEGER NOT NULL,
                correct INTEGER NOT NULL,
                answered_at TEXT NOT NULL,
                received_at TEXT NOT NULL
            );
            CREATE TABLE session_devices (
                session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                device_id TEXT NOT NULL,
                label TEXT NOT NULL,
                joined_at TEXT NOT NULL,
                PRIMARY KEY (session_id, device_id)
            );
            -- Exact drifted table from developer DB: no label_short column.
            CREATE TABLE diagram_labels (
                pdf_sha256 TEXT NOT NULL,
                diagram_id TEXT NOT NULL,
                node_id TEXT NOT NULL,
                label TEXT NOT NULL,
                verified_at TEXT NOT NULL,
                PRIMARY KEY(pdf_sha256, diagram_id, node_id)
            );
            CREATE TABLE teacher_pin (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                pin_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE teacher_sessions (
                token_hash TEXT PRIMARY KEY,
                csrf_token TEXT NOT NULL,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL
            );
            CREATE TABLE chapter_ulr (
                chapter_id INTEGER PRIMARY KEY REFERENCES chapters(id) ON DELETE CASCADE,
                schema_version TEXT NOT NULL,
                ulr_json TEXT NOT NULL,
                summary_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE page_ocr_cache (
                cache_key TEXT PRIMARY KEY,
                page_sha256 TEXT NOT NULL,
                ocr_language TEXT NOT NULL,
                dpi INTEGER NOT NULL,
                text TEXT NOT NULL,
                confidence REAL NOT NULL,
                uncertain INTEGER NOT NULL DEFAULT 0,
                uncertainty_reason TEXT,
                blocks_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE chapter_diagrams (
                pdf_sha256 TEXT NOT NULL,
                diagram_id TEXT NOT NULL,
                diagram_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (pdf_sha256, diagram_id)
            );
            CREATE TABLE diagram_edges (
                pdf_sha256 TEXT NOT NULL,
                diagram_id TEXT NOT NULL,
                edge_id TEXT NOT NULL,
                connection_type TEXT,
                verified INTEGER NOT NULL DEFAULT 1,
                verified_at TEXT NOT NULL,
                PRIMARY KEY (pdf_sha256, diagram_id, edge_id)
            );
            CREATE INDEX chunks_chapter ON chunks(chapter_id, position);
            CREATE INDEX sessions_chapter ON sessions(chapter_id);
            CREATE INDEX quiz_attempts_chapter ON quiz_attempts(chapter_id);
            CREATE INDEX page_ocr_cache_sha_idx ON page_ocr_cache(page_sha256);
            PRAGMA user_version = 6;
            """
        )
        conn.execute(
            "INSERT INTO chapters (id, subject, title, created_at, pdf_sha256) VALUES "
            "(1, 'Science', 'Electric circuits', '2026-12-11T07:36:17+00:00', ?), "
            "(2, 'Physics', 'Empty Diagrams Chapter', '2026-12-11T08:00:00+00:00', ?)",
            (pdf_sha, other_sha),
        )
        conn.execute(
            "INSERT INTO files"
            " (id, chapter_id, kind, filename, stored_name, media_type, size_bytes)"
            " VALUES (1, 1, 'pdf', 'electric-circuits.pdf', 'missing.pdf', 'application/pdf', 100)"
        )
        conn.execute(
            "INSERT INTO chunks (id, chapter_id, source, page, session_id, position, text)"
            " VALUES (1, 1, 'pdf', 2, NULL, 0, 'Ohm''s law states that V = IR.'), "
            "(2, 2, 'pdf', 1, NULL, 0, 'Work done equals force times displacement.')"
        )
        conn.executemany(
            "INSERT INTO diagram_labels (pdf_sha256, diagram_id, node_id, label, verified_at)"
            " VALUES (?, ?, ?, ?, ?)",
            [
                (
                    pdf_sha,
                    "parallel-circuit",
                    "r2",
                    "Resistor R2, 4 ohms verified",
                    "2026-12-11T09:00:00+00:00",
                ),
                (
                    other_sha,
                    "custom-diag",
                    "ammeter",
                    'Ammeter (label: "A 1")',
                    "2026-12-11T09:05:00+00:00",
                ),
                (
                    other_sha,
                    "custom-diag",
                    "long",
                    "Series resistor controlling total circuit current flow cleanly",
                    "2026-12-11T09:10:00+00:00",
                ),
            ],
        )
        conn.commit()
    finally:
        conn.close()
    return pdf_sha


def test_v6_repair_migration_preserves_data_and_is_idempotent(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    pdf_sha = _seed_broken_v6_database(settings.database_path)

    # Boot student and teacher apps (first startup migrates v6 -> v7).
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw_t,
    ):
        teacher = log_in_teacher(raw_t)

        # Verify DB integrity, user_version, schema columns, PK, and preserved rows.
        with sqlite3.connect(settings.database_path) as conn:
            assert conn.execute("PRAGMA integrity_check").fetchone() == ("ok",)
            assert conn.execute("PRAGMA user_version").fetchone() == (CURRENT_SCHEMA_VERSION,)
            cols = conn.execute("PRAGMA table_info(diagram_labels)").fetchall()
            col_names = [c[1] for c in cols]
            assert col_names == [
                "pdf_sha256",
                "diagram_id",
                "node_id",
                "label",
                "label_short",
                "verified_at",
            ]
            assert len(col_names) == len(set(col_names))
            # Composite PK (pdf_sha256=1, diagram_id=2, node_id=3) intact.
            assert [c[5] for c in cols] == [1, 2, 3, 0, 0, 0]

            rows = conn.execute(
                "SELECT node_id, label, label_short, verified_at"
                " FROM diagram_labels ORDER BY node_id"
            ).fetchall()
            assert rows == [
                (
                    "ammeter",
                    'Ammeter (label: "A 1")',
                    "A 1",
                    "2026-12-11T09:05:00+00:00",
                ),
                (
                    "long",
                    "Series resistor controlling total circuit current flow cleanly",
                    canonical_short_label(
                        "Series resistor controlling total circuit current flow cleanly"
                    ),
                    "2026-12-11T09:10:00+00:00",
                ),
                (
                    "r2",
                    "Resistor R2, 4 ohms verified",
                    "Resistor R2, 4 ohms verified",
                    "2026-12-11T09:00:00+00:00",
                ),
            ]
            assert all(len(r[2]) <= 40 for r in rows)

            files_ddl = conn.execute(
                "SELECT sql FROM sqlite_master WHERE type='table' AND name='files'"
            ).fetchone()[0]
            assert "'shared'" in files_ddl

        # All chapter endpoints work on multiple chapters after repair!
        assert {c["id"] for c in student.get("/api/chapters").json()} == {1, 2}
        assert student.get("/api/chapters/1").status_code == 200
        assert student.get("/api/chapters/2").status_code == 200
        assert student.get("/api/chapters/1/tutor").status_code == 200
        assert student.get("/api/chapters/1/quiz").status_code == 200

        # Diagram endpoint loads chapter 1 with repaired verified label_short and empty chapter 2.
        d1 = student.get("/api/chapters/1/diagrams")
        assert d1.status_code == 200
        r2_node = next(n for n in d1.json()["diagrams"][0]["nodes"] if n["id"] == "r2")
        assert r2_node["verified"] is True
        assert r2_node["label"] == "Resistor R2, 4 ohms verified"
        assert r2_node["label_short"] == "Resistor R2, 4 ohms verified"

        d2 = student.get("/api/chapters/2/diagrams")
        assert d2.status_code == 200
        assert d2.json()["diagrams"] == []

        # Missing chapter & missing stored file on disk return clean 404.
        assert student.get("/api/chapters/999").status_code == 404
        assert student.get("/api/chapters/999/diagrams").status_code == 404
        assert student.get("/files/1").status_code == 404

        # Teacher sharing a file works now that files.kind CHECK constraint accepts 'shared'.
        shared = teacher.post(
            "/api/teacher/chapters/1/files",
            files={"file": ("handout.txt", b"Ohm handout", "text/plain")},
        )
        assert shared.status_code == 201
        assert shared.json()["kind"] == "shared"

    # Re-running database initialization a second time must be a complete no-op without errors.
    Database(settings.database_path).initialize()
    with sqlite3.connect(settings.database_path) as conn:
        assert conn.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        assert conn.execute("PRAGMA user_version").fetchone() == (CURRENT_SCHEMA_VERSION,)
        assert conn.execute("SELECT COUNT(*) FROM diagram_labels").fetchone() == (3,)
        assert conn.execute("SELECT COUNT(*) FROM files").fetchone() == (2,)
    _ = pdf_sha


def test_diagram_sqlite_failure_logs_context_and_hides_raw_sql(
    settings: Settings, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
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

        def broken_verified(_sha: str | None) -> dict[tuple[str, str], tuple[str, str]]:
            raise sqlite3.OperationalError("simulated missing table or column")

        monkeypatch.setattr(student.app.state.repo, "verified_labels", broken_verified)
        caplog.clear()
        err_resp = student.get(f"/api/chapters/{cid}/diagrams")
        assert err_resp.status_code == 500
        detail = err_resp.json()["detail"]
        assert "SQL" not in detail
        assert "sqlite3" not in detail
        assert str(settings.database_path) not in detail
        assert any(f"chapter_id={cid}" in rec.message for rec in caplog.records)
        # Main chapter endpoints stay healthy!
        assert student.get(f"/api/chapters/{cid}").status_code == 200
        assert student.get(f"/api/chapters/{cid}/tutor").status_code == 200
        assert student.get(f"/api/chapters/{cid}/quiz").status_code == 200


def test_default_data_dir_resolves_to_server_root_from_any_cwd(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.chdir(REPO_ROOT)
    s_root = Settings(_env_file=None)
    monkeypatch.chdir(SERVER_ROOT)
    s_srv = Settings(_env_file=None)
    assert s_root.database_path == s_srv.database_path == (SERVER_ROOT / "data" / "saha.sqlite3")


def _row_counts(path: Path) -> dict[str, int]:
    with sqlite3.connect(path) as conn:
        tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")]
        return {t: conn.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0] for t in tables}  # noqa: S608 - names come from sqlite_master


def test_drifted_v6_upgrades_to_fresh_schema_with_all_rows(tmp_path: Path) -> None:
    drifted = tmp_path / "drifted.sqlite3"
    _seed_broken_v6_database(drifted)
    before = _row_counts(drifted)
    db = Database(drifted)
    issues = db.audit()
    assert "diagram_labels: missing column label_short" in issues
    assert "files: constraint lacks 'shared'" in issues

    db.initialize()
    assert db.audit() == []
    after = _row_counts(drifted)
    assert {t: after[t] for t in before} == before

    fresh = Database(tmp_path / "fresh.sqlite3")
    fresh.initialize()
    assert fresh.audit() == []
    db.initialize()  # second run is a no-op
    assert _row_counts(drifted) == after


def test_readiness_reports_schema_drift_and_health_aliases(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    with TestClient(create_student_app(settings)) as client:
        assert client.get("/api/health/live").json() == {"status": "live"}
        assert client.get("/api/health/ready").json()["database"]["ok"] is True
        with sqlite3.connect(settings.database_path) as conn:
            conn.execute("ALTER TABLE chapters ADD COLUMN stray TEXT")
        ready = client.get("/api/health/ready")
        assert ready.status_code == 503
        assert "schema drift" in ready.json()["database"]["integrity"]
    with TestClient(create_teacher_app(settings)) as teacher:
        assert teacher.get("/api/health/live").status_code == 200
        assert teacher.get("/api/health/ready").status_code == 503
