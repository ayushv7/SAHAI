"""Application factories: the student server and the teacher server (SPEC "Servers").

Both open the same SQLite database (WAL mode). Teacher routes exist only on the teacher server.
"""

import asyncio
import contextlib
import logging
import re
import sqlite3
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from http import HTTPStatus
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from saha_server.auth import LoginLimiter, require_teacher
from saha_server.backup import prune_old_audio
from saha_server.config import Settings, gemini_model_warning, validate_production_settings
from saha_server.db import Database
from saha_server.diagram_jobs import DiagramJobManager
from saha_server.ingest import delete_documents
from saha_server.limiters import BoundedSlotLimiter, SlidingWindowLimiter
from saha_server.notes import create_notes_provider
from saha_server.observability import configure_logging, request_correlation
from saha_server.providers.diagram import create_diagram_extractor
from saha_server.providers.sign import create_sign_service
from saha_server.providers.speech import (
    AudioLimiter,
    SpeechProvider,
    WhisperSpeechProvider,
    create_speech_provider,
)
from saha_server.providers.translation import create_translator
from saha_server.providers.tutor import TutorBusyError, create_tutor_provider
from saha_server.quiz import QuizBank
from saha_server.repository import Repository
from saha_server.routes import read, student, teacher
from saha_server.sessions import SessionHub, SessionWatcher
from saha_server.upload_jobs import UploadJobStore

log = logging.getLogger(__name__)
_VALID_REQUEST_ID = re.compile(r"^[A-Za-z0-9_.\-]{8,64}$")


def _shared_state(app: FastAPI, settings: Settings, repo: Repository, db: Database) -> None:
    app.state.settings = settings
    app.state.db = db
    app.state.repo = repo
    app.state.tutor = create_tutor_provider(settings)
    app.state.diagrams = create_diagram_extractor(settings)
    app.state.quizzes = QuizBank.from_dir(settings.fixtures_dir / settings.quiz_dir)
    app.state.ocr_semaphore = asyncio.Semaphore(settings.max_ocr_concurrent)
    app.state.upload_jobs = UploadJobStore(repo=repo)
    app.state.upload_tasks = set()
    app.state.translator = create_translator(settings)
    app.state.notes = create_notes_provider(settings)
    app.state.sign = create_sign_service(settings)
    # shortcut: one gate per process; the student and teacher servers each have their own, and
    # Ollama queues between them. Upgrade to a cross-process queue if both get heavy LLM traffic.
    app.state.llm_limiter = BoundedSlotLimiter(
        settings.tutor_max_concurrent,
        settings.tutor_max_queue,
        lambda: TutorBusyError("The local model is busy with other questions. Try again shortly."),
        wait_timeout_s=settings.ollama_queue_timeout_seconds,
    )
    app.state.diagram_jobs = DiagramJobManager(
        settings=settings, repo=repo, llm_limiter=app.state.llm_limiter
    )

    @app.exception_handler(sqlite3.Error)
    async def _database_error_handler(request: Request, exc: sqlite3.Error) -> JSONResponse:
        log.exception(
            "SQLite error on %s %s (db=%s): %s",
            request.method,
            request.url.path,
            settings.database_path,
            type(exc).__name__,
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "detail": "Could not read data from the local database.",
                "code": "database_error",
            },
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http_error_handler(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = HTTPStatus(exc.status_code).phrase.lower().replace(" ", "_").replace("-", "_")
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.detail, "code": code},
            headers=exc.headers,
        )

    @app.exception_handler(Exception)
    async def _unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
        log.exception("Unhandled %s on %s %s", type(exc).__name__, request.method, request.url.path)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "detail": "Something went wrong on the school server.",
                "code": "internal_error",
            },
        )


def _startup_cleanup(repo: Repository, settings: Settings) -> None:
    if warning := gemini_model_warning(settings):
        log.warning(warning)
    if failed := repo.fail_interrupted_upload_jobs():
        log.warning("Marked %d upload job(s) interrupted by a restart as failed", failed)
    if interrupted_diag := repo.fail_interrupted_diagram_jobs():
        log.warning("Marked %d diagram job(s) interrupted by a restart as failed", interrupted_diag)
    if removed := prune_old_audio(
        settings.audio_dir, older_than_days=settings.audio_retention_days
    ):
        log.info("Deleted %d retained audio file(s) past the retention period", removed)


async def _daily_cleanup(repo: Repository, settings: Settings) -> None:
    while True:
        await asyncio.sleep(24 * 3600)
        prune_old_audio(settings.audio_dir, older_than_days=settings.audio_retention_days)
        cutoff = datetime.now(UTC) - timedelta(days=settings.student_lesson_retention_days)
        delete_documents(
            repo, settings, repo.student_documents_before(cutoff.isoformat(timespec="seconds"))
        )


async def _cancel_uploads(app: FastAPI) -> None:
    pending = list(app.state.upload_tasks)
    for task in pending:
        task.cancel()
    for task in pending:
        with contextlib.suppress(asyncio.CancelledError):
            await task


def _install_middleware(app: FastAPI, settings: Settings) -> None:
    if settings.cors_origin_list:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origin_list,
            allow_credentials=True,
            allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
            allow_headers=["Content-Type", "X-CSRF-Token", "X-Request-ID"],
            expose_headers=["X-Request-ID"],
        )

    @app.middleware("http")
    async def _correlation_and_security(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        incoming_id = request.headers.get("X-Request-ID", "").strip()
        req_id = incoming_id if _VALID_REQUEST_ID.fullmatch(incoming_id) else uuid.uuid4().hex[:16]
        t0 = time.monotonic()
        with request_correlation(req_id):
            response = await call_next(request)
            elapsed_ms = (time.monotonic() - t0) * 1000.0
            if not request.url.path.startswith("/assets/"):
                log.info(
                    "%s %s -> %s (%.1fms)",
                    request.method,
                    request.url.path,
                    response.status_code,
                    elapsed_ms,
                )
        response.headers["X-Request-ID"] = req_id
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        return response


def create_student_app(
    settings: Settings | None = None,
    speech_factory: Callable[[], SpeechProvider] | None = None,
) -> FastAPI:
    """Student server (:8000, open on the LAN): the student app, reads, joining and quiz sync."""
    settings = settings or Settings()
    configure_logging()
    validate_production_settings(settings)
    db = Database(settings.database_path)
    repo = Repository(db)
    make_speech = speech_factory or (lambda: create_speech_provider(settings))
    hub = SessionHub(repo, make_speech, poll_interval_s=min(settings.watch_interval_s, 0.25))
    watcher = SessionWatcher(hub, settings.watch_interval_s)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        log.info(
            "Initializing student DB (%s mode) at %s",
            settings.app_env,
            settings.database_path.resolve(),
        )
        db.initialize()
        if interrupted_diag := repo.fail_interrupted_diagram_jobs():
            log.warning(
                "Marked %d diagram job(s) interrupted by a previous run as failed",
                interrupted_diag,
            )
        # Classes left live by a previous run of this server have no caption runner any more.
        if ended := repo.end_orphaned_sessions():
            log.warning("Ended %d class(es) left live by a previous run", ended)
        cutoff = datetime.now(UTC) - timedelta(days=settings.student_lesson_retention_days)
        if expired := delete_documents(
            repo, settings, repo.student_documents_before(cutoff.isoformat(timespec="seconds"))
        ):
            log.info("Deleted %d student document(s) past the retention period", expired)
        watching = asyncio.create_task(watcher.run(), name="session-watcher")
        yield
        watching.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await watching
        await hub.shutdown()
        await app.state.diagram_jobs.shutdown()
        await _cancel_uploads(app)

    app = FastAPI(title="SAHA student server", lifespan=lifespan)
    _shared_state(app, settings, repo, db)
    app.state.hub = hub
    app.state.speech_factory = make_speech
    app.state.tutor_rate_limiter = SlidingWindowLimiter(
        max_requests=settings.tutor_rate_limit_per_minute, window_seconds=60.0
    )
    # One Whisper model for students' own recordings; it loads on first use.
    app.state.recording_speech = (
        WhisperSpeechProvider.from_settings(settings) if settings.speech == "whisper" else None
    )
    app.state.audio_limiter = AudioLimiter(
        settings.whisper_max_concurrent, settings.whisper_max_queue
    )
    app.state.sign_rate_limiter = SlidingWindowLimiter(max_requests=60, window_seconds=60.0)
    app.state.document_rate_limiter = SlidingWindowLimiter(
        max_requests=settings.student_upload_rate_per_hour, window_seconds=3600.0
    )
    _install_middleware(app, settings)
    app.include_router(read.router)
    app.include_router(student.router)
    if settings.web_dist is not None:
        _serve_web(app, settings.web_dist)
    return app


def create_teacher_app(
    settings: Settings | None = None,
    speech_factory: Callable[[], SpeechProvider] | None = None,
) -> FastAPI:
    """Teacher server (:8001): the teacher console and every write, behind the teacher PIN."""
    settings = settings or Settings()
    configure_logging()
    validate_production_settings(settings)
    db = Database(settings.database_path)
    repo = Repository(db)
    make_speech = speech_factory or (lambda: create_speech_provider(settings))

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        log.info(
            "Initializing teacher DB (%s mode) at %s",
            settings.app_env,
            settings.database_path.resolve(),
        )
        db.initialize()
        _startup_cleanup(repo, settings)
        daily = asyncio.create_task(_daily_cleanup(repo, settings), name="daily-cleanup")
        yield
        daily.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await daily
        await _cancel_uploads(app)
        await app.state.diagram_jobs.shutdown()

    app = FastAPI(title="SAHA teacher server", lifespan=lifespan)
    _shared_state(app, settings, repo, db)
    app.state.speech = make_speech()
    app.state.audio_limiter = AudioLimiter(
        settings.whisper_max_concurrent, settings.whisper_max_queue
    )
    app.state.limiter = LoginLimiter()
    _install_middleware(app, settings)
    app.include_router(teacher.public)
    app.include_router(teacher.router)
    app.include_router(read.router, dependencies=[Depends(require_teacher)])
    if settings.teacher_web_dist is not None:
        _serve_web(app, settings.teacher_web_dist)
    return app


def _serve_web(app: FastAPI, dist: Path) -> None:
    """Serves a built app, falling back to index.html for client-side routes."""
    root = dist.resolve()
    index = root / "index.html"
    if not index.is_file():
        raise FileNotFoundError(f"{dist} has no index.html; run npm run build first")

    # Unknown API paths are "not found" for every method (the page route below only does GET).
    @app.api_route(
        "/api/{rest:path}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        include_in_schema=False,
    )
    def unknown_api(rest: str) -> None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"No API route /api/{rest}")

    @app.get("/{path:path}", include_in_schema=False)
    def web(path: str) -> FileResponse:
        if path.startswith(("api/", "files/", "ws/")):
            raise HTTPException(status.HTTP_404_NOT_FOUND)
        candidate = (root / path).resolve()
        if candidate.is_relative_to(root) and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(index)
