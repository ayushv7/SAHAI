"""Student server only: health, tutor questions, quiz sync, live captions and "My documents"."""

import asyncio
import json
import secrets
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.responses import FileResponse

from saha_server.adaptive_tuner import tune_adaptive_comfort
from saha_server.agent import Lesson, ask_voice
from saha_server.ingest import delete_documents, docx_text, read_limited, run_upload_job
from saha_server.lan import lan_address
from saha_server.limiters import BACKGROUND, INTERACTIVE
from saha_server.notes import RECORDING_SETTING, write_notes
from saha_server.observability import probe_readiness
from saha_server.pdf import UnreadablePdfError
from saha_server.providers.cloud import CloudSettings, GrokTranslator
from saha_server.providers.sign import word_order_response
from saha_server.providers.speech import (
    AudioBusyError,
    AudioTooLongError,
    InvalidAudioError,
    SpeechUnavailableError,
    WhisperSpeechProvider,
)
from saha_server.providers.tutor import OllamaTutor, TutorBusyError, TutorUnavailableError
from saha_server.routes.deps import (
    DEVICE_COOKIE,
    chapter_questions_for,
    checked_diagrams,
    device_hash,
    diagrams_of,
    guard_owned_content,
    hash_device_token,
    repo_of,
    settings_of,
    tutor_of,
    upload_jobs_of,
)
from saha_server.schemas import (
    AdaptiveTuneRequest,
    AdaptiveTuneResponse,
    ChapterDetail,
    ChapterSummary,
    Chunk,
    HealthResponse,
    ProviderStatus,
    QuizAttempt,
    ReadinessResponse,
    RejectedAttempt,
    SavedNotes,
    SignClip,
    SignGlossRequest,
    SignGlossResponse,
    SignLanguage,
    StudentDocumentOptions,
    SyncResult,
    TranscriptLine,
    TutorAskRequest,
    TutorAskResponse,
    UploadJobStatus,
    VoiceAskRequest,
    VoiceAskResponse,
    VoiceNavigateRequest,
    VoiceNavigateResponse,
    VoicePageContext,
)
from saha_server.sessions import SessionHub
from saha_server.ulr_extractor import (
    image_to_single_page_pdf,
    install_hint,
    installed_ocr_languages,
    safe_filename,
    validate_pdf_bytes,
    validate_upload_signature,
)
from saha_server.voice_navigator import resolve_voice_navigation

# Every route with a chapter_id or file_id hides other devices' own documents.
router = APIRouter(dependencies=[Depends(guard_owned_content)])


@router.get("/api/health")
def health(request: Request) -> HealthResponse:
    speech = request.app.state.speech_factory()
    settings = settings_of(request)
    return HealthResponse(
        lan_host=settings.lan_host or lan_address(),
        environment=settings.app_env,
        providers=[
            ProviderStatus(kind="speech", name=speech.name, simulated=speech.simulated),
            tutor_of(request).status,
            diagrams_of(request).status,
        ],
    )


@router.get("/api/health/live")
def live() -> dict[str, str]:
    """Liveness: the process answers. Readiness is the route below."""
    return {"status": "live"}


@router.get("/api/ready")
@router.get("/api/health/ready")
def ready(request: Request, response: Response) -> ReadinessResponse:
    settings = settings_of(request)
    report = probe_readiness(
        db=request.app.state.db,
        settings=settings,
        speech=request.app.state.speech_factory(),
        tutor=tutor_of(request),
        diagrams=diagrams_of(request),
    )
    if report.status == "unavailable":
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return report


@router.post("/api/chapters/{chapter_id}/tutor/ask")
async def ask_tutor(request: Request, chapter_id: int, body: TutorAskRequest) -> TutorAskResponse:
    """Answers a chapter question using retrieved database passages and the configured tutor."""
    client = request.client.host if request.client else "unknown"
    allowed, retry_after = request.app.state.tutor_rate_limiter.check(client)
    if not allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"Too many tutor questions. Try again in {retry_after} seconds.",
            headers={"Retry-After": str(retry_after)},
        )
    exists, pdf_sha256, chunks = repo_of(request).chapter_chunks(chapter_id)
    if not exists:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Chapter not found.")
    diagram = (
        next(
            (d for d in checked_diagrams(request, pdf_sha256) if d.id == body.diagram_id),
            None,
        )
        if body.diagram_id
        else None
    )
    try:
        async with request.app.state.llm_limiter.slot(INTERACTIVE):
            return await tutor_of(request).ask(
                chapter_id,
                body.question,
                chunks,
                mode=body.mode,
                pdf_sha256=pdf_sha256,
                passage_ids=body.passage_ids,
                diagram=diagram,
                follow_up_context=body.follow_up_context,
            )
    except TutorBusyError as error:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            str(error),
            headers={"Retry-After": "2"},
        ) from error
    except TutorUnavailableError as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error


@router.post("/api/quiz-attempts")
def sync_attempts(request: Request, attempts: list[QuizAttempt]) -> SyncResult:
    """Accepts attempts queued on devices. Safe to retry: ids already stored are accepted again.

    Correctness is re-marked here from the quiz itself rather than trusted from the device.
    """
    repo = repo_of(request)
    accepted: list[QuizAttempt] = []
    rejected: list[RejectedAttempt] = []
    questions: dict[int, dict[str, int]] = {}
    for attempt in attempts:
        if attempt.chapter_id not in questions:
            bank = chapter_questions_for(request, attempt.chapter_id) or []
            questions[attempt.chapter_id] = {q.id: q.answer_index for q in bank}
        answer_index = questions[attempt.chapter_id].get(attempt.question_id)
        if answer_index is None:
            rejected.append(RejectedAttempt(id=attempt.id, reason="Unknown chapter or question."))
            continue
        accepted.append(
            attempt.model_copy(update={"correct": attempt.chosen_index == answer_index})
        )
    repo.save_attempts(accepted)
    return SyncResult(accepted=[a.id for a in accepted], rejected=rejected)


@router.websocket("/ws/sessions/{session_id}")
async def caption_socket(
    websocket: WebSocket,
    session_id: int,
    device: Annotated[str, Query(max_length=200)] = "",
) -> None:
    """Live captions for a student device. `device` is a short description, never a name."""
    hub: SessionHub = websocket.app.state.hub
    if hub.repo.session(session_id) is None:
        await websocket.close(code=4404, reason="Session not found")
        return
    await websocket.accept()
    if not await hub.subscribe(session_id, websocket, device):
        await websocket.close()
        return
    try:
        while True:
            await websocket.receive_text()  # clients only listen; this waits for disconnect
    except (WebSocketDisconnect, RuntimeError):
        # RuntimeError: the hub already closed the socket because the session ended.
        pass
    finally:
        await hub.unsubscribe(session_id, websocket)


# ---------- "My documents": a student's own files, private to this device (Spec2 §0.2) ----------

STUDENT_SUFFIXES = {".pdf", ".png", ".jpg", ".jpeg", ".txt", ".md", ".docx"}
_DEVICE_COOKIE_AGE_S = 365 * 24 * 3600


def _device(request: Request, response: Response) -> str:
    """This browser's device hash, issuing the anonymous cookie on first use."""
    mine = device_hash(request)
    if mine is None:
        token = secrets.token_hex(16)  # 128 random bits; only its hash is stored
        mine = hash_device_token(token)
        response.set_cookie(
            DEVICE_COOKIE,
            token,
            max_age=_DEVICE_COOKIE_AGE_S,
            httponly=True,
            samesite="strict",
            secure=settings_of(request).secure_cookie,
        )
    return mine


def _owned(request: Request, chapter_id: int) -> str:
    """The device hash, if `chapter_id` is this device's own document; otherwise 404."""
    mine = device_hash(request)
    exists, owner = repo_of(request).chapter_owner(chapter_id)
    if not exists or owner is None or owner != mine:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found.")
    return owner


@router.get("/api/student/documents/options")
def document_options(request: Request) -> StudentDocumentOptions:
    settings = settings_of(request)
    return StudentDocumentOptions(
        enabled=settings.student_uploads,
        ocr_languages=installed_ocr_languages(),
        translation=settings.translation != "off",
        cloud_translation=CloudSettings(repo_of(request), settings).client("translation")
        is not None,
        max_upload_bytes=settings.max_upload_bytes,
    )


@router.get("/api/student/documents")
def list_documents(request: Request) -> list[ChapterSummary]:
    mine = device_hash(request)
    return repo_of(request).owned_chapters(mine) if mine else []


@router.post("/api/student/documents", status_code=status.HTTP_202_ACCEPTED)
async def upload_document(
    request: Request,
    response: Response,
    file: Annotated[UploadFile, File()],
    language: Annotated[str, Form(max_length=40)] = "auto",
    title: Annotated[str | None, Form(max_length=160)] = None,
    cloud: Annotated[bool, Form()] = False,
) -> UploadJobStatus:
    settings = settings_of(request)
    if not settings.student_uploads:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Uploads are turned off on this server.")
    translator = request.app.state.translator
    if cloud:
        # Only when the student asked for it and the school turned cloud translation on.
        client = CloudSettings(repo_of(request), settings).client("translation")
        if client is None:
            raise HTTPException(status.HTTP_409_CONFLICT, "Cloud translation is turned off.")
        translator = GrokTranslator(client)

    mine = _device(request, response)
    # By address, not cookie: a client that drops its cookie must not get a fresh allowance.
    client = request.client.host if request.client else "unknown"
    allowed, retry_after = request.app.state.document_rate_limiter.check(client)
    if not allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"Too many uploads from this device. Try again in {retry_after} seconds.",
            headers={"Retry-After": str(retry_after)},
        )

    installed = installed_ocr_languages()
    if language == "auto":
        # Every installed pack at once: Tesseract then reads mixed-language pages too.
        ocr_language = "+".join(sorted(installed, key=lambda lang: lang != "eng")) or None
    elif language in installed:
        ocr_language = language
    elif language.isalpha() and len(language) == 3:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, install_hint(language))
    else:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Choose a document language.")

    name = safe_filename(file.filename, "document.pdf")
    raw = await read_limited(file, settings.max_upload_bytes, "document")
    text: str | None = None
    pdf_bytes: bytes | None = None
    try:
        suffix, media_type = validate_upload_signature(name, raw, STUDENT_SUFFIXES)
        if suffix == ".pdf":
            pdf_bytes = raw
            total_pages = validate_pdf_bytes(raw)
        elif suffix in {".png", ".jpg", ".jpeg"}:
            pdf_bytes = image_to_single_page_pdf(raw, "png" if suffix == ".png" else "jpeg")
            total_pages = 1
        else:
            text = docx_text(raw) if suffix == ".docx" else raw.decode("utf-8")
            total_pages = 1
    except UnreadablePdfError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error

    jobs = upload_jobs_of(request)
    job = jobs.create(total_pages=total_pages, message=f"Queued {total_pages} page(s)...")
    task = asyncio.create_task(
        run_upload_job(
            job_id=job.job_id,
            jobs=jobs,
            ocr_semaphore=request.app.state.ocr_semaphore,
            settings=settings,
            repo=repo_of(request),
            subject="My documents",
            title=(title or "").strip() or Path(name).stem,
            educational_level=None,
            doc_name=name,
            doc_suffix=suffix,
            doc_media_type=media_type,
            raw_doc_bytes=raw,
            pdf_bytes=pdf_bytes,
            notes_file=None,
            ocr_language=ocr_language,
            owner_hash=mine,
            text=text,
            translator=translator,
            llm_limiter=request.app.state.llm_limiter,
        )
    )
    tasks: set[asyncio.Task[None]] = request.app.state.upload_tasks
    tasks.add(task)
    task.add_done_callback(tasks.discard)
    return job


@router.get("/api/student/documents/jobs/{job_id}")
def document_job(request: Request, job_id: str) -> UploadJobStatus:
    job = upload_jobs_of(request).get(job_id)
    if job is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Upload job not found.")
    # A finished job names its chapter: only the owning device may read it.
    if job.chapter_id is not None:
        _owned(request, job.chapter_id)
    return job


@router.get("/api/student/documents/{chapter_id}")
def get_document(request: Request, chapter_id: int) -> ChapterDetail:
    _owned(request, chapter_id)
    detail = repo_of(request).chapter_detail(chapter_id)
    if detail is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found.")
    return detail


@router.delete("/api/student/documents/{chapter_id}")
def delete_document(request: Request, chapter_id: int) -> dict[str, int]:
    _owned(request, chapter_id)
    delete_documents(repo_of(request), settings_of(request), [chapter_id])
    return {"deleted": chapter_id}


# ---------- "Record this lesson": a private recording → transcript → notes (Spec2 §0.3) ----------


def recording_allowed(request: Request) -> bool:
    return repo_of(request).setting(RECORDING_SETTING) != "false"


def _recorder(request: Request) -> WhisperSpeechProvider:
    speech = request.app.state.recording_speech
    if not isinstance(speech, WhisperSpeechProvider):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Recording needs local Whisper (SPEECH=whisper) on the server.",
        )
    return speech


@router.get("/api/student/recordings/options")
def recording_options(request: Request) -> dict[str, bool]:
    return {
        "allowed": recording_allowed(request),
        "whisper": isinstance(request.app.state.recording_speech, WhisperSpeechProvider),
        "notes": request.app.state.notes is not None,
    }


@router.post("/api/student/recordings", status_code=status.HTTP_201_CREATED)
def start_recording(request: Request, response: Response) -> ChapterSummary:
    if not recording_allowed(request):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Your teacher has turned off recording.")
    _recorder(request)
    mine = _device(request, response)
    title = f"Recording {datetime.now(UTC).strftime('%d %b %Y, %H:%M')} UTC"
    repo = repo_of(request)
    chapter_id = repo.create_chapter("My recordings", title, "", [], [], owner_hash=mine)
    return next(c for c in repo.owned_chapters(mine) if c.id == chapter_id)


@router.post("/api/student/recordings/{chapter_id}/audio")
async def recording_audio(
    request: Request, chapter_id: int, audio: Annotated[UploadFile, File()]
) -> list[Chunk]:
    """Transcribes one chunk with local Whisper. The audio itself is never stored."""
    _owned(request, chapter_id)
    if not recording_allowed(request):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Your teacher has turned off recording.")
    speech = _recorder(request)
    data = await read_limited(audio, settings_of(request).max_audio_chunk_bytes, "audio chunk")
    try:
        async with request.app.state.audio_limiter.slot():
            segments = await asyncio.to_thread(speech.transcribe_chunk, data)
    except AudioBusyError as error:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, str(error), headers={"Retry-After": "2"}
        ) from error
    except (InvalidAudioError, AudioTooLongError) as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error
    except SpeechUnavailableError as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error
    texts = [seg.text.strip() for seg in segments if seg.text.strip()]
    return repo_of(request).append_chunks(chapter_id, "transcript", texts) if texts else []


@router.post("/api/student/recordings/{chapter_id}/notes")
async def recording_notes(request: Request, chapter_id: int) -> SavedNotes:
    mine = _owned(request, chapter_id)
    detail = repo_of(request).chapter_detail(chapter_id)
    chunks = detail.chunks if detail else []
    lines = [TranscriptLine(seq=i + 1, text=c.text, offset_ms=0) for i, c in enumerate(chunks)]
    notes, dropped, model = await write_notes(request, lines)
    return repo_of(request).save_notes(
        owner_kind="student",
        owner_ref=mine,
        session_id=None,
        chapter_id=chapter_id,
        notes=notes,
        model=model,
        dropped_points=dropped,
    )


# ---------- Experimental sign view (Spec2 §0.4) ----------


@router.get("/api/sign/options")
def sign_options(request: Request) -> dict[str, str | bool]:
    return {
        "default_language": settings_of(request).sign_language,
        "model": request.app.state.sign.glosser is not None,
    }


@router.get("/api/sign/lexicon")
def sign_lexicon(request: Request, language: SignLanguage = "isl") -> list[SignClip]:
    return repo_of(request).sign_clips(language)


@router.get("/api/sign/clips/{clip_id}")
def sign_clip(request: Request, clip_id: int) -> FileResponse:
    found = repo_of(request).sign_clip_file(clip_id)
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Clip not found.")
    stored_name, media_type = found
    path = settings_of(request).files_dir / Path(stored_name).name
    if not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Clip not found.")
    return FileResponse(path, media_type=media_type)


@router.post("/api/sign/gloss")
async def sign_gloss(request: Request, body: SignGlossRequest) -> SignGlossResponse:
    """Gloss for one finished caption line. Partial captions are never sent here."""
    client = request.client.host if request.client else "unknown"
    allowed, retry_after = request.app.state.sign_rate_limiter.check(client)
    if not allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many sign requests.",
            headers={"Retry-After": str(retry_after)},
        )
    language = body.language or settings_of(request).sign_language
    clips = {c.gloss: c.url for c in repo_of(request).sign_clips(language)}
    service = request.app.state.sign
    try:
        async with request.app.state.llm_limiter.slot(BACKGROUND):
            return await service.gloss(body.text, language, clips)
    except TutorBusyError:
        # The model is busy with questions: English word order now, labelled as such.
        return word_order_response(body.text, language, clips)


# ---------- SAHA Voice: allowlisted lesson tools (Spec2 §8.2) ----------


@router.post("/api/chapters/{chapter_id}/voice/ask")
async def voice_ask(request: Request, chapter_id: int, body: VoiceAskRequest) -> VoiceAskResponse:
    client = request.client.host if request.client else "unknown"
    allowed, retry_after = request.app.state.tutor_rate_limiter.check(client)
    if not allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"Too many questions. Try again in {retry_after} seconds.",
            headers={"Retry-After": str(retry_after)},
        )
    exists, pdf_sha256, chunks = repo_of(request).chapter_chunks(chapter_id)
    if not exists:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Chapter not found.")
    lesson = Lesson(
        chapter_id=chapter_id,
        pdf_sha256=pdf_sha256,
        chunks=chunks,
        diagrams=checked_diagrams(request, pdf_sha256),
        questions=chapter_questions_for(request, chapter_id) or [],
    )
    tutor = tutor_of(request)
    try:
        async with request.app.state.llm_limiter.slot(INTERACTIVE):
            return await ask_voice(
                question=body.question,
                lesson=lesson,
                tutor=tutor,
                settings=settings_of(request),
                diagram_id=body.diagram_id,
                planner_on=isinstance(tutor, OllamaTutor),
            )
    except TutorBusyError as error:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, str(error), headers={"Retry-After": "2"}
        ) from error
    except TutorUnavailableError as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error


# ---------- Central voice navigation capture & adaptive sensory tuning ----------


def _voice_nav_transcriber(request: Request) -> object:
    rec = getattr(request.app.state, "recording_speech", None)
    if isinstance(rec, WhisperSpeechProvider):
        return rec
    factory = getattr(request.app.state, "speech_factory", None)
    if callable(factory):
        sp = factory()
        if callable(getattr(sp, "transcribe_chunk", None)):
            return sp
    raise HTTPException(
        status.HTTP_409_CONFLICT,
        "Local speech recognition (SPEECH=whisper) is not enabled on the server.",
    )


@router.post("/api/voice/navigate", response_model=VoiceNavigateResponse)
async def voice_navigate_text(
    request: Request, body: VoiceNavigateRequest
) -> VoiceNavigateResponse:
    """Resolve a student's spoken or typed command into an allowlisted SAHA route."""
    settings = settings_of(request)
    async with request.app.state.llm_limiter.slot(INTERACTIVE):
        return await resolve_voice_navigation(
            body.transcript,
            repo=repo_of(request),
            settings=settings,
            current_path=body.current_path,
            owner_hash=device_hash(request),
            pathways=body.pathways,
            page_context=body.page_context,
            use_ollama=isinstance(tutor_of(request), OllamaTutor),
        )


@router.post("/api/voice/navigate-audio", response_model=VoiceNavigateResponse)
async def voice_navigate_audio(
    request: Request,
    audio: Annotated[UploadFile, File()],
    current_path: Annotated[str, Form()] = "/",
    pathways_json: Annotated[str, Form()] = "[]",
    page_context_json: Annotated[str, Form()] = "",
) -> VoiceNavigateResponse:
    """Transcribe a student audio clip via local Whisper and run page-aware AI action."""
    transcriber = _voice_nav_transcriber(request)
    data = await read_limited(audio, settings_of(request).max_audio_chunk_bytes, "voice command")
    try:
        async with request.app.state.audio_limiter.slot():
            segments = await asyncio.to_thread(transcriber.transcribe_chunk, data)  # type: ignore[attr-defined]
    except AudioBusyError as error:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, str(error), headers={"Retry-After": "2"}
        ) from error
    except (InvalidAudioError, AudioTooLongError) as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error
    except SpeechUnavailableError as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error

    transcript = " ".join(
        seg.text.strip() for seg in segments if getattr(seg, "text", "").strip()
    ).strip()
    if not transcript:
        return VoiceNavigateResponse(
            transcript="",
            action="none",
            resolved=False,
            route=None,
            title="No speech detected",
            reason="No clear speech was heard. Speak closer to the mic or type your request.",
            confidence=0.0,
            origin="local-ai",
        )

    try:
        parsed_pw = json.loads(pathways_json)
        pathways = [str(p) for p in parsed_pw] if isinstance(parsed_pw, list) else []
    except json.JSONDecodeError:
        pathways = []

    parsed_ctx: VoicePageContext | None = None
    if page_context_json.strip():
        try:
            parsed_ctx = VoicePageContext.model_validate_json(page_context_json)
        except ValueError:
            parsed_ctx = None

    async with request.app.state.llm_limiter.slot(INTERACTIVE):
        return await resolve_voice_navigation(
            transcript,
            repo=repo_of(request),
            settings=settings_of(request),
            current_path=current_path,
            owner_hash=device_hash(request),
            pathways=pathways,
            page_context=parsed_ctx,
            use_ollama=isinstance(tutor_of(request), OllamaTutor),
        )


@router.post("/api/adaptive/tune", response_model=AdaptiveTuneResponse)
async def adaptive_tune(request: Request, body: AdaptiveTuneRequest) -> AdaptiveTuneResponse:
    """Adjust text, highlight, or contrast from profile and 1..5 comfort rating."""
    settings = settings_of(request)
    use_ollama = isinstance(tutor_of(request), OllamaTutor)
    if use_ollama and body.rating < 4:
        async with request.app.state.llm_limiter.slot(BACKGROUND):
            return await tune_adaptive_comfort(
                prop=body.property,
                current_level=body.current_level,
                rating=body.rating,
                pathways=body.pathways,
                preferred_direction=body.preferred_direction,
                history=body.history,
                settings=settings,
                use_ollama=True,
            )
    return await tune_adaptive_comfort(
        prop=body.property,
        current_level=body.current_level,
        rating=body.rating,
        pathways=body.pathways,
        preferred_direction=body.preferred_direction,
        history=body.history,
        settings=settings,
        use_ollama=False,
    )
