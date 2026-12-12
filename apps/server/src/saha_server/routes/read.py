"""Read-only routes, on both servers (the teacher server puts them behind its login)."""

import asyncio
import logging
import sqlite3
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Request, Response, status
from fastapi.responses import FileResponse, StreamingResponse

from saha_server.pages import docx_page_layouts, page_layouts, render_page
from saha_server.routes.deps import (
    chapter_quiz_bundle,
    checked_diagrams,
    diagram_jobs_of,
    diagrams_of,
    fingerprint,
    guard_owned_content,
    repo_of,
    settings_of,
    tutor_of,
)
from saha_server.schemas import (
    AnalyzeDiagramsRequest,
    ChapterDetail,
    ChapterSummary,
    CloudDiagramHealth,
    DiagramAnalysisJob,
    DiagramAskRequest,
    DiagramAskResponse,
    DiagramRuntimeHealth,
    DiagramSet,
    PageLayout,
    Quiz,
    SavedNotes,
    SessionStatus,
    SessionSummary,
    TutorPack,
    UlrDocument,
)
from saha_server.ulr import Provenance, UlrTextBlock

_DOCX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

# Every route with a chapter_id or file_id hides other devices' own documents.
router = APIRouter(dependencies=[Depends(guard_owned_content)])
log = logging.getLogger(__name__)


@router.get("/api/chapters")
def list_chapters(request: Request) -> list[ChapterSummary]:
    return repo_of(request).list_chapters()


@router.get("/api/chapters/{chapter_id}")
def get_chapter(request: Request, chapter_id: int) -> ChapterDetail:
    detail = repo_of(request).chapter_detail(chapter_id)
    if detail is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Chapter not found.")
    return detail


@router.get("/api/chapters/{chapter_id}/ulr")
def get_chapter_ulr(request: Request, chapter_id: int) -> UlrDocument:
    repo = repo_of(request)
    stored = repo.chapter_ulr(chapter_id)
    if stored is not None:
        return stored
    detail = repo.chapter_detail(chapter_id)
    if detail is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Chapter not found.")
    _, pdf_sha256 = repo.pdf_fingerprint(chapter_id)
    pdf_file = next((f for f in detail.files if f.kind == "pdf"), None)
    pdf_chunks = [c for c in detail.chunks if c.source == "pdf"]
    return UlrDocument(
        chapter_id=detail.id,
        subject=detail.subject,
        title=detail.title,
        pdf_sha256=pdf_sha256 or "",
        original_filename=pdf_file.filename if pdf_file else "chapter.pdf",
        original_file_preserved=pdf_file is not None,
        text_blocks=[
            UlrTextBlock(
                id=f"chunk-{c.id}",
                kind="paragraph",
                text=c.text,
                provenance=Provenance(
                    page=c.page or 1,
                    method="heuristic",
                    origin="derived",
                    confidence=0.8,
                    uncertain=True,
                    uncertainty_reason="Synthesized from stored chunks for a legacy chapter.",
                ),
            )
            for c in pdf_chunks
        ],
        warnings=["Legacy chapter without stored ULR extraction; blocks synthesized from chunks."],
    )


@router.get("/api/chapters/{chapter_id}/tutor")
def tutor_pack(request: Request, chapter_id: int) -> TutorPack:
    """Pre-written answers for this chapter (empty if it is not one we have answers for)."""
    pdf_sha256 = fingerprint(request, chapter_id)
    tutor = tutor_of(request)
    return TutorPack(provider=tutor.status, answers=tutor.answers_for(pdf_sha256))


@router.get("/api/diagrams/health")
def diagram_runtime_health(request: Request) -> DiagramRuntimeHealth:
    """Truthful status of local Ollama vision runtime, Qwen3-VL model, Tesseract OCR, and queue."""
    return diagram_jobs_of(request).runtime_health()


@router.get("/api/diagrams/cloud-health")
def diagram_cloud_health(request: Request, refresh: bool = False) -> CloudDiagramHealth:
    """Lightweight check for free OpenRouter diagram model readiness (no student docs sent)."""
    return diagram_jobs_of(request).cloud_health(force_refresh=refresh)


@router.get("/api/chapters/{chapter_id}/diagrams")
def chapter_diagrams(request: Request, chapter_id: int) -> DiagramSet:
    pdf_sha256 = fingerprint(request, chapter_id)
    try:
        return DiagramSet(
            extractor=diagrams_of(request).status,
            diagrams=checked_diagrams(request, pdf_sha256, chapter_id=chapter_id),
        )
    except sqlite3.Error as error:
        log.exception(
            "Diagram retrieval failed for chapter_id=%s (%s %s)",
            chapter_id,
            request.method,
            request.url.path,
        )
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "Could not load chapter diagrams from the local database.",
        ) from error


@router.post("/api/chapters/{chapter_id}/diagrams/analyze")
async def analyze_chapter_diagrams_async(
    request: Request,
    chapter_id: int,
    body: Annotated[AnalyzeDiagramsRequest | None, Body()] = None,
    x_diagram_cloud_key: Annotated[str | None, Header(alias="X-Diagram-Cloud-Key")] = None,
    x_cloud_consent: Annotated[str | None, Header(alias="X-Cloud-Diagram-Consent")] = None,
) -> list[DiagramAnalysisJob]:
    """Detect candidates on a visible page/diagram and enqueue progressive AI analysis."""
    fingerprint(request, chapter_id)
    req = body or AnalyzeDiagramsRequest()
    if req.use_cloud and (x_cloud_consent or "").strip().lower() != "granted":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Explicit student consent is required before sending a diagram crop to Cloud AI.",
        )
    return await diagram_jobs_of(request).enqueue_analysis(
        chapter_id,
        page=req.page,
        diagram_id=req.diagram_id,
        force=req.force,
        preload_next=req.preload_next,
        use_cloud=req.use_cloud,
        use_opensource_cloud=req.use_opensource_cloud,
        cloud_base_url=req.cloud_base_url,
        cloud_model=req.cloud_model,
        cloud_api_key=x_diagram_cloud_key,
    )


@router.post("/api/chapters/{chapter_id}/diagrams/{diagram_id}/ask")
async def ask_chapter_diagram(
    request: Request,
    chapter_id: int,
    diagram_id: str,
    body: DiagramAskRequest,
    x_cloud_consent: Annotated[str | None, Header(alias="X-Cloud-Diagram-Consent")] = None,
) -> DiagramAskResponse:
    """Answer a follow-up question using only this diagram's image crop and verified graph."""
    fingerprint(request, chapter_id)
    if body.use_cloud and (x_cloud_consent or "").strip().lower() != "granted":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Explicit student consent is required before sending a diagram question to Cloud AI.",
        )
    res = await diagram_jobs_of(request).ask_diagram(
        chapter_id, diagram_id, body.question, use_cloud=body.use_cloud
    )
    if res is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diagram crop not found for chapter.")
    return res


@router.get("/api/chapters/{chapter_id}/diagrams/jobs")
def list_chapter_diagram_jobs(request: Request, chapter_id: int) -> list[DiagramAnalysisJob]:
    fingerprint(request, chapter_id)
    mgr = diagram_jobs_of(request)
    jobs = repo_of(request).list_diagram_jobs(chapter_id)
    return [mgr.get_job(j.job_id) or j for j in jobs]


@router.get("/api/chapters/{chapter_id}/diagrams/jobs/{job_id}")
def get_chapter_diagram_job(request: Request, chapter_id: int, job_id: str) -> DiagramAnalysisJob:
    fingerprint(request, chapter_id)
    job = diagram_jobs_of(request).get_job(job_id)
    if job is None or job.chapter_id != chapter_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diagram analysis job not found.")
    return job


@router.post("/api/chapters/{chapter_id}/diagrams/jobs/{job_id}/cancel")
async def cancel_chapter_diagram_job(
    request: Request, chapter_id: int, job_id: str
) -> DiagramAnalysisJob:
    fingerprint(request, chapter_id)
    mgr = diagram_jobs_of(request)
    job = mgr.get_job(job_id)
    if job is None or job.chapter_id != chapter_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diagram analysis job not found.")
    updated = await mgr.cancel_job(job_id)
    if updated is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diagram analysis job not found.")
    return updated


@router.get("/api/chapters/{chapter_id}/diagrams/events")
async def stream_chapter_diagram_events(request: Request, chapter_id: int) -> StreamingResponse:
    """Server-Sent Events stream for real-time diagram analysis progress."""
    fingerprint(request, chapter_id)
    mgr = diagram_jobs_of(request)
    snapshot = repo_of(request).list_diagram_jobs(chapter_id)

    async def event_stream() -> AsyncIterator[str]:
        queue = mgr.subscribe(chapter_id)
        try:
            for item in snapshot[:12]:
                live = mgr.get_job(item.job_id) or item
                yield f"event: job\ndata: {live.model_dump_json()}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    update = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"event: job\ndata: {update.model_dump_json()}\n\n"
                except TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            mgr.unsubscribe(chapter_id, queue)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/api/chapters/{chapter_id}/diagrams/{diagram_id}/crop.png")
def chapter_diagram_crop(request: Request, chapter_id: int, diagram_id: str) -> Response:
    """Serve the extracted diagram crop PNG for verification and visual display."""
    pdf_sha256 = fingerprint(request, chapter_id)
    repo = repo_of(request)
    crop = repo.get_diagram_crop(pdf_sha256, diagram_id)
    if crop is None and not diagrams_of(request).simulated:
        diagram_jobs_of(request).detect_candidates(chapter_id)
        crop = repo.get_diagram_crop(pdf_sha256, diagram_id)
    if crop is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diagram crop not found.")
    cpath = diagram_jobs_of(request).crop_path(crop.crop_stored_name)
    if not cpath.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diagram crop image is missing.")
    return Response(
        cpath.read_bytes(),
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=86400"},
    )


@router.get("/api/chapters/{chapter_id}/quiz")
def chapter_quiz(request: Request, chapter_id: int) -> Quiz:
    bundle = chapter_quiz_bundle(request, chapter_id)
    if bundle is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Chapter not found.")
    questions, verified, source_label = bundle
    return Quiz(questions=questions, verified=verified, source_label=source_label)


@router.get("/api/chapters/{chapter_id}/notes")
def chapter_notes(request: Request, chapter_id: int) -> list[SavedNotes]:
    """AI notes from recordings of this chapter (a student's own, or the class's)."""
    if not repo_of(request).chapter_owner(chapter_id)[0]:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Chapter not found.")
    return repo_of(request).chapter_notes(chapter_id)


def _chapter_source_doc(request: Request, chapter_id: int) -> tuple[str, bytes, str | None]:
    repo = repo_of(request)
    detail = repo.chapter_detail(chapter_id)
    if detail is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Chapter not found.")
    pdf_file = next((f for f in detail.files if f.kind == "pdf"), None)
    notes_file = next((f for f in detail.files if f.kind == "notes"), None)
    target = pdf_file or notes_file
    stored = repo.stored_file(target.id) if target else None
    path = settings_of(request).files_dir / Path(stored.stored_name).name if stored else None
    doc_sha256 = repo.pdf_fingerprint(chapter_id)[1]
    if stored is not None and path is not None and path.is_file():
        if stored.media_type == "application/pdf":
            return "pdf", path.read_bytes(), doc_sha256
        if stored.media_type == _DOCX_MEDIA_TYPE:
            return "docx", path.read_bytes(), doc_sha256
    raise HTTPException(status.HTTP_404_NOT_FOUND, "This chapter has no PDF or DOCX pages.")


def _chapter_pdf(request: Request, chapter_id: int) -> tuple[bytes, str | None]:
    kind, raw, doc_sha256 = _chapter_source_doc(request, chapter_id)
    if kind != "pdf":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This chapter has no PDF pages.")
    return raw, doc_sha256


@router.get("/api/chapters/{chapter_id}/pages")
def chapter_pages(request: Request, chapter_id: int) -> list[PageLayout]:
    """PDF pages or DOCX sections with sentence and diagram regions for reading & narration."""
    kind, raw, pdf_sha256 = _chapter_source_doc(request, chapter_id)
    repo = repo_of(request)
    extractor = diagrams_of(request)
    mgr = diagram_jobs_of(request)
    if not extractor.simulated and not repo.list_diagram_crops(pdf_sha256):
        mgr.detect_candidates(chapter_id, page=1 if kind == "pdf" else None)

    diagrams = checked_diagrams(request, pdf_sha256, chapter_id=chapter_id)
    if kind == "docx":
        return docx_page_layouts(
            raw,
            pdf_sha256 or "",
            diagrams,
            max_dim=mgr.vision_settings.diagram_max_crop_dim,
        )
    crops = repo.list_diagram_crops(pdf_sha256)
    return page_layouts(raw, diagrams, crops=crops)


@router.get("/api/chapters/{chapter_id}/pages/{number}.png")
def chapter_page_image(request: Request, chapter_id: int, number: int) -> Response:
    pdf_bytes, _ = _chapter_pdf(request, chapter_id)
    try:
        png = render_page(pdf_bytes, number)
    except ValueError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such page.") from error
    return Response(
        png, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"}
    )


@router.get("/files/{file_id}")
def download_file(request: Request, file_id: int) -> FileResponse:
    stored = repo_of(request).stored_file(file_id)
    path = settings_of(request).files_dir / stored.stored_name if stored else None
    if stored is None or path is None or not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found.")
    return FileResponse(
        path,
        media_type=stored.media_type,
        filename=stored.filename,
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.get("/api/sessions")
def list_sessions(request: Request, status: SessionStatus = "live") -> list[SessionSummary]:
    return repo_of(request).list_sessions(status)


@router.get("/api/sessions/{session_id}")
def get_session(request: Request, session_id: int) -> SessionSummary:
    session = repo_of(request).session(session_id)
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session not found.")
    return session
