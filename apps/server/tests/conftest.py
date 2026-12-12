import time
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from saha_server.app import create_student_app, create_teacher_app
from saha_server.config import REPO_ROOT, Settings

FIXTURES = REPO_ROOT / "fixtures"
CHAPTER_PDF = FIXTURES / "chapter" / "electric-circuits.pdf"
CHAPTER_NOTES = FIXTURES / "chapter" / "electric-circuits-notes.md"
PIN = "246810"


def make_settings(tmp_path: Path, pace: float = 0.0) -> Settings:
    return Settings(
        data_dir=tmp_path / "data",
        lecture_pace_seconds=pace,
        watch_interval_s=0.02,
        _env_file=None,
    )


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    # A short pace keeps the scripted lecture live long enough to join mid-way.
    return make_settings(tmp_path, pace=0.02)


@pytest.fixture
def student(settings: Settings) -> Iterator[TestClient]:
    with TestClient(create_student_app(settings)) as client:
        yield client


@pytest.fixture
def teacher(settings: Settings) -> Iterator[TestClient]:
    """A teacher client that has set the PIN and sends its CSRF token on every request."""
    with TestClient(create_teacher_app(settings)) as client:
        yield log_in_teacher(client)


def log_in_teacher(client: TestClient) -> TestClient:
    response = client.post("/api/teacher/auth/setup", json={"pin": PIN})
    if response.status_code == 409:
        response = client.post("/api/teacher/auth/login", json={"pin": PIN})
    assert response.status_code == 200, response.text
    client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
    return client


def upload_chapter(teacher: TestClient, *, notes: bool = True) -> dict:
    files = {"pdf": ("electric-circuits.pdf", CHAPTER_PDF.read_bytes(), "application/pdf")}
    if notes:
        files["notes"] = ("notes.md", CHAPTER_NOTES.read_bytes(), "text/markdown")
    response = teacher.post(
        "/api/teacher/chapters",
        data={"subject": "Science", "title": "Electric circuits"},
        files=files,
    )
    assert response.status_code == 201, response.text
    return response.json()


def wait_until(condition: Callable[[], bool], timeout: float = 3.0) -> None:
    deadline = time.monotonic() + timeout
    while not condition():
        if time.monotonic() > deadline:
            raise AssertionError("timed out waiting")
        time.sleep(0.02)


def wait_for_runner(student: TestClient, session_id: int) -> None:
    """The student server notices a class the teacher started within one watch interval."""
    wait_until(lambda: session_id in student.app.state.hub.live)
