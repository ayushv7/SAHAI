from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from saha_server.app import create_teacher_app
from saha_server.auth import COOKIE, LoginLimiter
from saha_server.db import Database
from saha_server.repository import Repository
from tests.conftest import PIN, make_settings


def test_first_run_sets_a_pin_once_and_logs_in(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    with TestClient(create_teacher_app(settings)) as client:
        assert client.get("/api/teacher/auth").json() == {
            "pin_set": False,
            "logged_in": False,
            "csrf_token": None,
        }
        assert client.post("/api/teacher/auth/setup", json={"pin": "12345"}).status_code == 422
        assert client.post("/api/teacher/auth/setup", json={"pin": "12ab56"}).status_code == 422
        setup = client.post("/api/teacher/auth/setup", json={"pin": PIN})
        assert setup.status_code == 200
        assert setup.json()["logged_in"] is True
        cookie = setup.headers["set-cookie"]
        assert f"{COOKIE}=" in cookie
        assert "HttpOnly" in cookie
        assert "SameSite=strict" in cookie
        assert "Max-Age=28800" in cookie
        assert client.post("/api/teacher/auth/setup", json={"pin": "999999"}).status_code == 409

    stored = Repository(Database(settings.database_path)).pin_hash()
    assert stored is not None
    assert stored.startswith("$argon2")
    assert PIN not in stored


def test_writes_need_a_login_and_the_csrf_token(tmp_path: Path) -> None:
    with TestClient(create_teacher_app(make_settings(tmp_path))) as client:
        assert client.get("/api/teacher/overview").status_code == 401
        csrf = client.post("/api/teacher/auth/setup", json={"pin": PIN}).json()["csrf_token"]
        assert client.get("/api/teacher/overview").status_code == 200
        body = {"chapter_id": 1}
        assert client.post("/api/teacher/sessions", json=body).status_code == 403
        wrong = client.post("/api/teacher/sessions", json=body, headers={"X-CSRF-Token": "nope"})
        assert wrong.status_code == 403
        right = client.post("/api/teacher/sessions", json=body, headers={"X-CSRF-Token": csrf})
        assert right.status_code == 404  # authorised; chapter 1 does not exist yet


def test_login_logout_and_expiry(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    with TestClient(create_teacher_app(settings)) as client:
        client.post("/api/teacher/auth/setup", json={"pin": PIN})
        client.cookies.clear()
        assert client.post("/api/teacher/auth/login", json={"pin": "000000"}).status_code == 401
        login = client.post("/api/teacher/auth/login", json={"pin": PIN}).json()
        assert login["logged_in"] is True
        out = client.post("/api/teacher/auth/logout", headers={"X-CSRF-Token": login["csrf_token"]})
        assert out.json()["logged_in"] is False
        assert client.get("/api/teacher/overview").status_code == 401

        # A login older than 8 hours no longer works.
        login = client.post("/api/teacher/auth/login", json={"pin": PIN})
        assert login.status_code == 200
        past = (datetime.now(UTC) - timedelta(minutes=1)).isoformat(timespec="seconds")
        with Database(settings.database_path).connect() as conn:
            conn.execute("UPDATE teacher_sessions SET expires_at = ?", (past,))
        assert client.get("/api/teacher/overview").status_code == 401


def test_failed_logins_back_off(tmp_path: Path) -> None:
    with TestClient(create_teacher_app(make_settings(tmp_path))) as client:
        client.post("/api/teacher/auth/setup", json={"pin": PIN})
        client.cookies.clear()
        codes = [
            client.post("/api/teacher/auth/login", json={"pin": "000000"}).status_code
            for _ in range(5)
        ]
        assert codes[:4] == [401, 401, 401, 401]
        assert codes[4] == 429
        locked = client.post("/api/teacher/auth/login", json={"pin": PIN})
        assert locked.status_code == 429
        assert int(locked.headers["Retry-After"]) >= 1


def test_limiter_backoff_doubles_and_caps() -> None:
    now = [0.0]
    limiter = LoginLimiter(clock=lambda: now[0])
    waits = []
    for _ in range(14):
        limiter.failed("a")
        waits.append(limiter.retry_after("a"))
    assert waits[:3] == [0, 0, 0]
    assert waits[3:7] == [1, 2, 4, 8]
    assert max(waits) == 300
    limiter.succeeded("a")
    assert limiter.retry_after("a") == 0


def test_reset_pin_clears_it_and_every_login(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    with TestClient(create_teacher_app(settings)) as client:
        client.post("/api/teacher/auth/setup", json={"pin": PIN})
        Repository(Database(settings.database_path)).reset_pin()
        assert client.get("/api/teacher/auth").json()["pin_set"] is False
        assert client.get("/api/teacher/overview").status_code == 401
