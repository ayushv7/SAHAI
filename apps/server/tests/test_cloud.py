"""Optional Grok provider (Spec2 §0.6): encrypted key, opt-in features, labels, no fallback."""

import json
import logging
import stat
import threading
import time
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from saha_server.app import create_student_app, create_teacher_app
from saha_server.config import Settings
from saha_server.providers.cloud import CLOUD_LABEL
from tests.conftest import log_in_teacher, make_settings, upload_chapter

KEY = "xai-TEST-SECRET-key-abcd1234"
HINDI = "ओम का नियम: V = IR. प्रतिरोध 4 Ω है।"


class FakeXai:
    """OpenAI-format endpoints: GET /models, POST /chat/completions."""

    def __init__(self) -> None:
        self.status = 200
        self.reply = "{}"
        self.auth: list[str] = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:  # noqa: ARG002
                return

            def _send(self, code: int, body: dict[str, Any]) -> None:
                raw = json.dumps(body).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_GET(self) -> None:
                fake.auth.append(self.headers.get("Authorization", ""))
                self._send(fake.status, {"data": [{"id": "grok-b"}, {"id": "grok-a"}]})

            def do_POST(self) -> None:
                fake.auth.append(self.headers.get("Authorization", ""))
                length = int(self.headers.get("Content-Length", "0"))
                self.rfile.read(length)
                self._send(
                    fake.status,
                    {"choices": [{"message": {"role": "assistant", "content": fake.reply}}]},
                )

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}/v1"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()


@pytest.fixture
def xai() -> Iterator[FakeXai]:
    fake = FakeXai()
    yield fake
    fake.server.shutdown()


def cloud_settings(tmp_path: Path, xai: FakeXai) -> Settings:
    return make_settings(tmp_path).model_copy(
        update={"xai_base_url": xai.url, "xai_timeout_seconds": 5.0}
    )


def test_key_is_encrypted_never_returned_or_logged_and_features_default_off(
    tmp_path: Path, xai: FakeXai, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    settings = cloud_settings(tmp_path, xai)
    with TestClient(create_teacher_app(settings)) as raw:
        teacher = log_in_teacher(raw)
        start = teacher.get("/api/teacher/cloud").json()
        assert start["configured"] is False
        assert start["enabled"] == {"translation": False, "notes": False}

        responses = [teacher.put("/api/teacher/cloud/key", json={"api_key": KEY})]
        assert responses[0].json()["key_last4"] == "1234"
        stored = teacher.app.state.repo.setting("cloud.xai_key")
        assert stored
        assert KEY not in stored  # encrypted at rest
        secret = settings.data_dir / "secret.key"
        assert stat.S_IMODE(secret.stat().st_mode) == 0o600

        models = teacher.get("/api/teacher/cloud/models")
        assert models.json() == ["grok-a", "grok-b"]
        assert xai.auth[-1] == f"Bearer {KEY}"
        responses.append(models)
        responses.append(teacher.put("/api/teacher/cloud/model", json={"model": "grok-a"}))

        refused = teacher.put("/api/teacher/cloud/features/notes", json={"enabled": True})
        assert refused.status_code == 422
        on = teacher.put(
            "/api/teacher/cloud/features/notes",
            json={"enabled": True, "disclosure_accepted": True},
        )
        assert on.json()["enabled"]["notes"] is True
        assert on.json()["log"][-1]["feature"] == "notes"
        responses += [on, teacher.get("/api/teacher/cloud")]
        assert all(KEY not in r.text for r in responses)

        cleared = teacher.put("/api/teacher/cloud/key", json={"api_key": None}).json()
        assert cleared["configured"] is False
    assert KEY not in caplog.text


def test_cloud_notes_and_translation_are_opt_in_labelled_and_never_fall_back(
    tmp_path: Path, xai: FakeXai
) -> None:
    settings = cloud_settings(tmp_path, xai)
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw,
    ):
        teacher = log_in_teacher(raw)
        chapter = upload_chapter(teacher)
        session = teacher.post("/api/teacher/sessions", json={"chapter_id": chapter["id"]}).json()
        saved = teacher.app.state.repo.append_lines(
            session["id"], [("Current is the flow of electric charge.", 0)]
        )
        # Off by default: asking for the cloud is refused, not quietly done locally.
        assert (
            teacher.post(f"/api/teacher/sessions/{session['id']}/notes?cloud=true").status_code
            == 409
        )
        assert (
            student.post(
                "/api/student/documents",
                files={"file": ("h.txt", HINDI.encode())},
                data={"cloud": "true"},
            ).status_code
            == 409
        )

        teacher.put("/api/teacher/cloud/key", json={"api_key": KEY})
        teacher.put("/api/teacher/cloud/model", json={"model": "grok-a"})
        for feature in ["notes", "translation"]:
            teacher.put(
                f"/api/teacher/cloud/features/{feature}",
                json={"enabled": True, "disclosure_accepted": True},
            )
        assert student.get("/api/student/documents/options").json()["cloud_translation"] is True

        xai.reply = json.dumps(
            {
                "title": "Circuits",
                "sections": [
                    {
                        "heading": "Ideas",
                        "points": [
                            {
                                "kind": "definition",
                                "text": "Current is the flow of electric charge.",
                                "source_line_seqs": [saved[0].seq],
                            }
                        ],
                    }
                ],
            }
        )
        notes = teacher.post(f"/api/teacher/sessions/{session['id']}/notes?cloud=true")
        assert notes.status_code == 200, notes.text
        assert notes.json()["model"] == "grok:grok-a"

        xai.reply = json.dumps({"english": "Ohm's law: V = IR. Resistance is 4 Ω."})
        res = student.post(
            "/api/student/documents",
            files={"file": ("h.txt", HINDI.encode())},
            data={"cloud": "true"},
        )
        job = res.json()
        for _ in range(100):
            job = student.get(f"/api/student/documents/jobs/{job['job_id']}").json()
            if job["status"] in {"done", "error"}:
                break
            time.sleep(0.05)
        chunk = job["chapter"]["chunks"][0]
        assert chunk["translated_by"] == CLOUD_LABEL
        assert chunk["original"] == HINDI

        # The cloud fails: the error is shown; the local model is not used instead.
        xai.status = 503
        failed = teacher.post(f"/api/teacher/sessions/{session['id']}/notes?cloud=true")
        assert failed.status_code == 502
        assert "cloud model is unavailable" in failed.json()["detail"]


def test_refusals_carry_xais_own_reason() -> None:
    from saha_server.providers.cloud import _reason

    assert _reason({"error": "Incorrect API key provided: gs***ZA."}) == (
        ": Incorrect API key provided: gs***ZA."
    )
    assert _reason({"error": {"message": "Model not found"}}) == ": Model not found"
    assert _reason({}) == "."
    assert _reason({"error": "x" * 500}).endswith("…")
