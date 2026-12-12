import uuid
from pathlib import Path

import pytest
from fastapi import WebSocketDisconnect
from fastapi.testclient import TestClient

from saha_server.app import create_student_app
from tests.conftest import (
    CHAPTER_PDF,
    make_settings,
    upload_chapter,
    wait_for_runner,
    wait_until,
)

TEACHER_ROUTES = [
    ("post", "/api/teacher/chapters"),
    ("post", "/api/teacher/sessions"),
    ("post", "/api/teacher/sessions/1/end"),
    ("put", "/api/teacher/sessions/1/lines/1"),
    ("get", "/api/teacher/diagrams/review"),
    ("post", "/api/teacher/diagrams/1/parallel-circuit/r2/verify"),
    ("get", "/api/teacher/insights/1"),
    ("get", "/api/teacher/overview"),
    ("post", "/api/teacher/auth/login"),
    ("post", "/api/teacher/auth/setup"),
    ("get", "/api/teacher/health"),
]
# The old single-server write paths. GET routes share some of these paths, so a write there is
# "method not allowed" rather than "not found"; either way nothing can be written.
OLD_WRITES = ["/api/chapters", "/api/sessions", "/api/sessions/1/end"]


def test_teacher_routes_do_not_exist_on_the_student_server(student: TestClient) -> None:
    for method, path in TEACHER_ROUTES:
        response = getattr(student, method)(path)
        assert response.status_code == 404, f"{method} {path} -> {response.status_code}"
    for path in OLD_WRITES:
        assert student.post(path).status_code in {404, 405}, path
    with pytest.raises(WebSocketDisconnect), student.websocket_connect("/ws/teacher/sessions/1"):
        pass


def test_upload_returns_an_extraction_preview_and_a_file_can_be_shared(
    student: TestClient, teacher: TestClient
) -> None:
    chapter = upload_chapter(teacher)
    assert {c["page"] for c in chapter["chunks"] if c["source"] == "pdf"} == {1, 2, 3}
    shared = teacher.post(
        f"/api/teacher/chapters/{chapter['id']}/files",
        files={"file": ("board.pdf", CHAPTER_PDF.read_bytes(), "application/pdf")},
    )
    assert shared.status_code == 201
    assert shared.json()["kind"] == "shared"
    kinds = [f["kind"] for f in student.get(f"/api/chapters/{chapter['id']}").json()["files"]]
    assert kinds == ["pdf", "notes", "shared"]
    bad = teacher.post(
        f"/api/teacher/chapters/{chapter['id']}/files",
        files={"file": ("run.exe", b"MZ", "application/octet-stream")},
    )
    assert bad.status_code == 422


def test_transcript_lines_can_be_corrected(student: TestClient, teacher: TestClient) -> None:
    chapter = upload_chapter(teacher, notes=False)
    session = teacher.post("/api/teacher/sessions", json={"chapter_id": chapter["id"]}).json()
    wait_for_runner(student, session["id"])
    wait_until(lambda: student.get(f"/api/sessions/{session['id']}").json()["status"] == "ended")
    fixed = teacher.put(
        f"/api/teacher/sessions/{session['id']}/lines/2",
        json={"text": "An electric current is a flow of charge through a copper wire."},
    )
    assert fixed.status_code == 200
    assert fixed.json()["corrected"] is True
    detail = student.get(f"/api/chapters/{chapter['id']}").json()
    line = detail["transcripts"][0]["lines"][1]
    assert line == {**line, "corrected": True, "text": fixed.json()["text"]}
    chunks = " ".join(c["text"] for c in detail["chunks"] if c["source"] == "transcript")
    assert "copper wire." in chunks
    missing = teacher.put(f"/api/teacher/sessions/{session['id']}/lines/99", json={"text": "x"})
    assert missing.status_code == 404


def test_diagram_review_marks_labels_teacher_verified(
    student: TestClient, teacher: TestClient
) -> None:
    chapter = upload_chapter(teacher, notes=False)
    queue = teacher.get("/api/teacher/diagrams/review").json()
    assert [(i["node_id"], i["label"]) for i in queue] == [("r2", "Resistor R2, 4 ohms")]

    verified = teacher.post(
        f"/api/teacher/diagrams/{chapter['id']}/parallel-circuit/r2/verify",
        json={"label": "Resistor R2, 6 ohms", "label_short": "R2 = 6 Ω"},
    )
    assert verified.status_code == 200
    assert teacher.get("/api/teacher/diagrams/review").json() == []

    nodes = student.get(f"/api/chapters/{chapter['id']}/diagrams").json()["diagrams"][0]["nodes"]
    r2 = next(n for n in nodes if n["id"] == "r2")
    assert r2 == {**r2, "verified": True, "label": "Resistor R2, 6 ohms", "label_short": "R2 = 6 Ω"}
    wrong = teacher.post(
        f"/api/teacher/diagrams/{chapter['id']}/parallel-circuit/nope/verify",
        json={"label": "x", "label_short": ""},
    )
    assert wrong.status_code == 404


def test_insights_are_aggregate_only(student: TestClient, teacher: TestClient) -> None:
    chapter = upload_chapter(teacher, notes=False)

    def attempt(question_id: str, chosen: int) -> dict:
        return {
            "id": str(uuid.uuid4()),
            "chapter_id": chapter["id"],
            "question_id": question_id,
            "chosen_index": chosen,
            "correct": False,
            "answered_at": "2026-12-11T09:00:00+00:00",
        }

    student.post(
        "/api/quiz-attempts",
        json=[attempt("ohm-equation", 0), attempt("ohm-double", 0), attempt("pd-unit", 2)],
    )
    insights = teacher.get(f"/api/teacher/insights/{chapter['id']}").json()
    assert insights["answers"] == 3
    by_topic = {t["topic"]: (t["answers"], t["correct"]) for t in insights["topics"]}
    assert by_topic["Ohm's law"] == (2, 1)
    assert by_topic["Potential difference"] == (1, 1)
    assert by_topic["Resistance"] == (0, 0)
    assert set(insights) == {"chapter_id", "chapter_title", "answers", "topics"}

    overview = teacher.get("/api/teacher/overview").json()
    assert overview == {**overview, "chapters": 1, "answers": 3, "correct": 2, "live": None}
    assert [c["id"] for c in overview["recent"]] == [chapter["id"]]


def test_teacher_health_gives_the_student_address(teacher: TestClient) -> None:
    health = teacher.get("/api/teacher/health").json()
    assert health["student_port"] == 8000
    assert health["pin_set"] is True
    assert health["lan_host"]


def test_teacher_routes_are_404_even_when_the_student_app_is_served(tmp_path: Path) -> None:
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html><title>SAHA</title>")
    settings = make_settings(tmp_path).model_copy(update={"web_dist": dist})
    with TestClient(create_student_app(settings)) as student:
        assert student.post("/api/teacher/sessions", json={"chapter_id": 1}).status_code == 404
        assert student.put("/api/teacher/sessions/1/lines/1", json={"text": "x"}).status_code == 404
        assert student.get("/api/teacher/overview").status_code == 404
        assert student.get("/learn/1").status_code == 200  # the app's own pages still load
