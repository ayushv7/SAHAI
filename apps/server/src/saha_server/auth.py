"""Teacher server sign-in: one PIN per school server, set on first run.

- The PIN is stored only as an argon2 hash.
- A login is an opaque token in an httpOnly, SameSite=Strict cookie; only its SHA-256 is stored,
  and it expires after 8 hours.
- Writes need the login's CSRF token in the X-CSRF-Token header.
- Failed logins back off per client: after 3 misses, 1 s, 2 s, 4 s … up to 5 minutes.
"""

import hashlib
import hmac
import secrets
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import HTTPException, Request, Response, WebSocket, status

from saha_server.repository import Repository

COOKIE = "saha_teacher"
CSRF_HEADER = "X-CSRF-Token"
SESSION_HOURS = 8
FREE_ATTEMPTS = 3
MAX_LOCKOUT_S = 300

_hasher = PasswordHasher()


def hash_pin(pin: str) -> str:
    return _hasher.hash(pin)


def pin_matches(pin_hash: str, pin: str) -> bool:
    try:
        return _hasher.verify(pin_hash, pin)
    except (VerificationError, InvalidHashError):
        return False


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


@dataclass
class _Failures:
    count: int = 0
    locked_until: float = 0.0


@dataclass
class LoginLimiter:
    """In-memory, per client address. A restart forgets it, which only makes it easier to log in."""

    clock: Callable[[], float] = time.monotonic
    _clients: dict[str, _Failures] = field(default_factory=dict)

    def retry_after(self, client: str) -> int:
        """Seconds the client must wait before trying again (0: allowed now)."""
        state = self._clients.get(client)
        if not state:
            return 0
        return max(0, int(state.locked_until - self.clock() + 0.999))

    def failed(self, client: str) -> None:
        state = self._clients.setdefault(client, _Failures())
        state.count += 1
        if state.count > FREE_ATTEMPTS:
            delay = min(2 ** (state.count - FREE_ATTEMPTS - 1), MAX_LOCKOUT_S)
            state.locked_until = self.clock() + delay

    def succeeded(self, client: str) -> None:
        self._clients.pop(client, None)


def start_login(repo: Repository, response: Response, secure_cookie: bool) -> str:
    """Creates a login, sets its cookie, and returns its CSRF token."""
    token = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(24)
    expires = datetime.now(UTC) + timedelta(hours=SESSION_HOURS)
    repo.add_login(_token_hash(token), csrf, expires.isoformat(timespec="seconds"))
    response.set_cookie(
        COOKIE,
        token,
        max_age=SESSION_HOURS * 3600,
        httponly=True,
        samesite="strict",
        secure=secure_cookie,
        path="/",
    )
    return csrf


def end_login(repo: Repository, request: Request, response: Response) -> None:
    token = request.cookies.get(COOKIE)
    if token:
        repo.remove_login(_token_hash(token))
    response.delete_cookie(COOKIE, path="/", samesite="strict", httponly=True)


def current_csrf(repo: Repository, cookies: dict[str, str]) -> str | None:
    """The CSRF token of the caller's login, or None if not logged in."""
    token = cookies.get(COOKIE)
    return repo.login(_token_hash(token)) if token else None


def _repo(request: Request) -> Repository:
    repo: Repository = request.app.state.repo
    return repo


def require_teacher(request: Request) -> None:
    """Dependency: a valid teacher login; writes also need the matching CSRF token."""
    csrf = current_csrf(_repo(request), request.cookies)
    if csrf is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Log in with the teacher PIN.")
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        sent = request.headers.get(CSRF_HEADER, "")
        if not hmac.compare_digest(sent, csrf):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Missing or wrong CSRF token.")


def teacher_websocket_allowed(websocket: WebSocket) -> bool:
    repo: Repository = websocket.app.state.repo
    return current_csrf(repo, websocket.cookies) is not None
