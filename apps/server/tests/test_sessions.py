import json
from pathlib import Path

import pytest
from fastapi import WebSocketDisconnect
from fastapi.testclient import TestClient
from starlette.testclient import WebSocketTestSession

from saha_server.app import create_student_app, create_teacher_app
from saha_server.config import REPO_ROOT
from saha_server.sessions import clean_device_label
from tests.conftest import (
    log_in_teacher,
    make_settings,
    upload_chapter,
    wait_for_runner,
    wait_until,
)

SCRIPT = json.loads((REPO_ROOT / "fixtures/lecture/electric-circuits.json").read_text())["lines"]


def collect_until_end(ws: WebSocketTestSession) -> tuple[dict, list[dict]]:
    hello = ws.receive_json()
    messages = []
    while (message := ws.receive_json())["type"] != "end":
        messages.append(message)
    return hello, messages


def start_class(teacher: TestClient, chapter_id: int) -> dict:
    response = teacher.post("/api/teacher/sessions", json={"chapter_id": chapter_id})
    assert response.status_code == 201, response.text
    return response.json()


def test_class_started_on_the_teacher_server_captions_every_student_device(
    student: TestClient, teacher: TestClient
) -> None:
    chapter = upload_chapter(teacher)
    session = start_class(teacher, chapter["id"])
    assert session["status"] == "live"
    wait_for_runner(student, session["id"])
    assert [s["id"] for s in student.get("/api/sessions?status=live").json()] == [session["id"]]

    url = f"/ws/sessions/{session['id']}"
    with student.websocket_connect(url) as one, student.websocket_connect(url) as two:
        results = [collect_until_end(one), collect_until_end(two)]

    for hello, messages in results:
        assert hello["type"] == "hello"
        # Lines spoken before a device joined arrive in hello; later ones arrive live.
        finals = hello["lines"] + [m["line"] for m in messages if m["type"] == "final"]
        assert [line["text"] for line in finals] == SCRIPT
        assert any(m["type"] == "partial" for m in messages)

    detail = teacher.get(f"/api/chapters/{chapter['id']}").json()
    (transcript,) = detail["transcripts"]
    assert transcript["session"]["status"] == "ended"
    assert [line["text"] for line in transcript["lines"]] == SCRIPT
    chunks = [c for c in detail["chunks"] if c["source"] == "transcript"]
    assert 0 < len(chunks) < len(SCRIPT)


def test_teacher_ends_a_class_and_students_are_told(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, pace=30)
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw_teacher,
    ):
        teacher = log_in_teacher(raw_teacher)
        chapter = upload_chapter(teacher, notes=False)
        session = start_class(teacher, chapter["id"])
        wait_for_runner(student, session["id"])
        with student.websocket_connect(f"/ws/sessions/{session['id']}") as ws:
            assert ws.receive_json()["status"] == "live"
            ended = teacher.post(f"/api/teacher/sessions/{session['id']}/end").json()
            assert ended["status"] == "ended"
            assert ws.receive_json() == {"type": "end"}
        wait_until(lambda: session["id"] not in student.app.state.hub.live)
        with student.websocket_connect(f"/ws/sessions/{session['id']}") as late:
            assert late.receive_json()["status"] == "ended"


def test_teacher_monitor_sees_devices_join_and_leave(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, pace=30)
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw_teacher,
    ):
        teacher = log_in_teacher(raw_teacher)
        chapter = upload_chapter(teacher, notes=False)
        session = start_class(teacher, chapter["id"])
        wait_for_runner(student, session["id"])
        with teacher.websocket_connect(f"/ws/teacher/sessions/{session['id']}") as monitor:
            assert monitor.receive_json()["type"] == "hello"
            assert monitor.receive_json() == {"type": "devices", "devices": []}
            phone = f"/ws/sessions/{session['id']}?device=Android%20phone%20%C2%B7%20Chrome"
            with student.websocket_connect(phone) as ws:
                ws.receive_json()
                joined = monitor.receive_json()
                assert [d["label"] for d in joined["devices"]] == ["Android phone · Chrome"]
            assert monitor.receive_json() == {"type": "devices", "devices": []}


def test_monitor_needs_a_teacher_login(teacher: TestClient) -> None:
    chapter = upload_chapter(teacher, notes=False)
    session = start_class(teacher, chapter["id"])
    teacher.cookies.clear()
    with (
        pytest.raises(WebSocketDisconnect) as refused,
        teacher.websocket_connect(f"/ws/teacher/sessions/{session['id']}"),
    ):
        pass
    assert refused.value.code == 4401


def test_one_live_class_per_chapter_and_unknown_ids(
    student: TestClient, teacher: TestClient
) -> None:
    chapter = upload_chapter(teacher, notes=False)
    start_class(teacher, chapter["id"])
    again = teacher.post("/api/teacher/sessions", json={"chapter_id": chapter["id"]})
    assert again.status_code == 409
    assert teacher.post("/api/teacher/sessions", json={"chapter_id": 42}).status_code == 404
    assert teacher.post("/api/teacher/sessions/42/end").status_code == 404
    assert student.get("/api/sessions/42").status_code == 404


def test_restart_ends_classes_left_live(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, pace=30)
    with TestClient(create_teacher_app(settings)) as raw_teacher:
        teacher = log_in_teacher(raw_teacher)
        chapter = upload_chapter(teacher, notes=False)
        session = start_class(teacher, chapter["id"])
    # No student server was running this class; when one starts, it closes it.
    with TestClient(create_student_app(settings)) as student:
        assert student.get(f"/api/sessions/{session['id']}").json()["status"] == "ended"


def test_device_labels_are_cleaned() -> None:
    assert clean_device_label("  iPad\n·\tSafari  ") == "iPad · Safari"
    assert clean_device_label("\u0000​") == "Unknown device"
    assert len(clean_device_label("x" * 500)) == 60
