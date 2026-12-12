"""Live classes on the student server: speech -> captions on every device -> saved transcript.

The teacher server starts and ends classes by writing to the shared database. The student server
runs a SessionWatcher that notices those changes and starts or stops the caption runner, and it
records which devices are following each class so the teacher console can list them.
"""

import asyncio
import contextlib
import logging
import time
import unicodedata
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from fastapi import WebSocket

from saha_server.providers.speech import SpeechProvider
from saha_server.repository import Repository
from saha_server.schemas import TranscriptLine

log = logging.getLogger(__name__)

DEVICE_LABEL_MAX = 60


def clean_device_label(raw: str) -> str:
    """A short, printable description such as "Android phone · Chrome". Never a name."""
    # Control, format and separator characters become spaces; runs of space collapse to one.
    spaced = "".join(" " if unicodedata.category(ch)[0] in {"C", "Z"} else ch for ch in raw)
    return " ".join(spaced.split())[:DEVICE_LABEL_MAX] or "Unknown device"


@dataclass
class LiveSession:
    id: int
    started: float = field(default_factory=time.monotonic)
    # Socket -> device id recorded in the database.
    subscribers: dict[WebSocket, str] = field(default_factory=dict)
    task: asyncio.Task[None] | None = None


class SessionHub:
    def __init__(
        self,
        repo: Repository,
        speech_factory: Callable[[], SpeechProvider],
        poll_interval_s: float = 0.25,
    ) -> None:
        self.repo = repo
        self.speech_factory = speech_factory
        self.poll_interval_s = poll_interval_s
        self.live: dict[int, LiveSession] = {}

    def start(self, session_id: int) -> None:
        session = LiveSession(id=session_id)
        self.live[session_id] = session
        session.task = asyncio.create_task(self._run(session), name=f"session-{session_id}")

    async def stop(self, session_id: int) -> None:
        """Stops the caption runner (the class was ended, or the server is shutting down)."""
        session = self.live.get(session_id)
        if session and session.task and not session.task.done():
            session.task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await session.task

    async def shutdown(self) -> None:
        for session_id in list(self.live):
            await self.stop(session_id)

    async def subscribe(self, session_id: int, websocket: WebSocket, device: str = "") -> bool:
        """Sends the saved lines, then registers for new ones. False if the class is over."""
        session = self.live.get(session_id)
        # Registering and reading the saved lines happen with no await in between, so every
        # final line is either in this hello or broadcast to us afterwards; never neither.
        if session is not None:
            device_id = uuid.uuid4().hex[:8]
            session.subscribers[websocket] = device_id
            self.repo.add_device(
                session_id,
                device_id,
                clean_device_label(device),
                datetime.now(UTC).isoformat(timespec="seconds"),
            )
        await websocket.send_json(
            {
                "type": "hello",
                "session_id": session_id,
                "status": "live" if session is not None else "ended",
                "lines": [line.model_dump() for line in self.repo.lines(session_id)],
            }
        )
        return session is not None

    async def unsubscribe(self, session_id: int, websocket: WebSocket) -> None:
        session = self.live.get(session_id)
        device_id = session.subscribers.pop(websocket, None) if session else None
        if device_id is not None:
            self.repo.remove_device(session_id, device_id)

    async def _run_pushed(self, session: LiveSession) -> None:
        """Relays lines committed to SQLite (e.g. from Whisper audio chunks) to students."""
        existing = self.repo.lines(session.id)
        last_seq = existing[-1].seq if existing else 0
        try:
            while True:
                current = self.repo.session(session.id)
                if current is None or current.status != "live":
                    break
                for line in self.repo.lines(session.id):
                    if line.seq > last_seq:
                        await self._broadcast(session, {"type": "final", "line": line.model_dump()})
                        last_seq = line.seq
                await asyncio.sleep(self.poll_interval_s)
        except asyncio.CancelledError:
            log.info("Session %s ended", session.id)
            raise
        except Exception:
            log.exception("Live speech relay failed in session %s", session.id)
        finally:
            self.repo.end_session(session.id)
            self.live.pop(session.id, None)
            await self._broadcast(session, {"type": "end"})
            for websocket in list(session.subscribers):
                with contextlib.suppress(Exception):
                    await websocket.close()

    async def _run(self, session: LiveSession) -> None:
        speech = self.speech_factory()
        if getattr(speech, "push_based", False):
            await self._run_pushed(session)
            return
        seq = 0
        try:
            async for event in speech.stream():
                if not event.final:
                    await self._broadcast(session, {"type": "partial", "text": event.text})
                    continue
                # The teacher may have ended the class between two lines.
                current = self.repo.session(session.id)
                if current is None or current.status != "live":
                    break
                seq += 1
                line = TranscriptLine(
                    seq=seq,
                    text=event.text,
                    offset_ms=round((time.monotonic() - session.started) * 1000),
                )
                self.repo.add_line(session.id, line)
                await self._broadcast(session, {"type": "final", "line": line.model_dump()})
        except asyncio.CancelledError:
            log.info("Session %s ended", session.id)
            raise
        except Exception:
            log.exception("Speech provider failed in session %s", session.id)
        finally:
            self.repo.end_session(session.id)
            self.live.pop(session.id, None)
            await self._broadcast(session, {"type": "end"})
            for websocket in list(session.subscribers):
                with contextlib.suppress(Exception):
                    await websocket.close()

    async def _broadcast(self, session: LiveSession, message: dict[str, Any]) -> None:
        for websocket in list(session.subscribers):
            try:
                await websocket.send_json(message)
            except Exception:  # noqa: BLE001 - a dropped device must not stop the class
                device_id = session.subscribers.pop(websocket, None)
                if device_id is not None:
                    self.repo.remove_device(session.id, device_id)


class SessionWatcher:
    """Polls the shared database for classes the teacher server started or ended."""

    def __init__(self, hub: SessionHub, interval_s: float) -> None:
        self.hub = hub
        self.interval_s = interval_s

    async def sync_once(self) -> None:
        live_ids = {s.id for s in self.hub.repo.list_sessions("live")}
        for session_id in live_ids - set(self.hub.live):
            self.hub.start(session_id)
        for session_id in set(self.hub.live) - live_ids:
            await self.hub.stop(session_id)

    async def run(self) -> None:
        while True:
            try:
                await self.sync_once()
            except Exception:  # keep watching after a transient database error
                log.exception("Could not check for class changes")
            await asyncio.sleep(self.interval_s)
