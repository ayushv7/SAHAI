"""Turns an uploaded document into a stored chapter: teacher chapters and student documents.

Moved out of routes/teacher.py so the student server can reuse it without teacher routes.
"""

import asyncio
import hashlib
import io
import uuid
import zipfile
from pathlib import Path
from xml.etree import ElementTree

from fastapi import HTTPException, UploadFile, status

from saha_server.chunking import TextChunk, chunk_notes, chunk_pages
from saha_server.config import Settings
from saha_server.diagram_config import load_diagram_vision_settings
from saha_server.diagram_pipeline.extractor import extract_docx_structure
from saha_server.limiters import BACKGROUND, BoundedSlotLimiter
from saha_server.pages import analyze_figures
from saha_server.pdf import UnreadablePdfError
from saha_server.providers.translation import (
    TranslationProvider,
    TranslationUnavailableError,
    detect_language,
    kept_tokens_missing,
)
from saha_server.providers.tutor import TutorBusyError
from saha_server.repository import NewFile, Repository
from saha_server.schemas import ChapterDetail, ChapterFileKind, ChunkSource, UlrDocument
from saha_server.ulr import (
    Provenance,
    UlrFigure,
    UlrPageSummary,
    UlrSection,
    UlrTable,
    UlrTextBlock,
)
from saha_server.ulr_extractor import ProgressCallback, extract_chapter_ulr
from saha_server.upload_jobs import UploadJobStore

_DOCX_TEXT = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_MAX_DOCX_XML = 20 * 1024 * 1024


async def read_limited(upload: UploadFile, limit: int, label: str) -> bytes:
    data = await upload.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(
            status.HTTP_413_CONTENT_TOO_LARGE,
            f"The {label} is larger than {limit // (1024 * 1024)} MB.",
        )
    if not data:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"The {label} is empty.")
    return data


def store_file(files_dir: Path, data: bytes, suffix: str) -> str:
    stored_name = f"{uuid.uuid4().hex}{suffix}"
    (files_dir / stored_name).write_bytes(data)
    return stored_name


def docx_text(data: bytes) -> str:
    """Paragraph/table text of a .docx (word/document.xml); allows diagram-only DOCX."""
    if not data.startswith(b"PK\x03\x04"):
        raise UnreadablePdfError("The file header is not a valid DOCX document.")
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            info = archive.getinfo("word/document.xml")
            if info.file_size > _MAX_DOCX_XML:  # zip bomb guard
                raise UnreadablePdfError("This DOCX document is too large to read.")
            root = ElementTree.fromstring(archive.read(info))  # noqa: S314 - stdlib parser expands no external entities
            has_media = any(n.startswith("word/media/") for n in archive.namelist())
    except (KeyError, zipfile.BadZipFile, ElementTree.ParseError) as error:
        raise UnreadablePdfError("This DOCX document could not be read.") from error
    paragraphs = [
        "".join(t.text or "" for t in p.iter(f"{_DOCX_TEXT}t")) for p in root.iter(f"{_DOCX_TEXT}p")
    ]
    text = "\n\n".join(p for p in paragraphs if p.strip())
    if not text.strip():
        if has_media:
            return "Document containing embedded diagram images."
        raise UnreadablePdfError("This DOCX document has no text.")
    return text


def _build_docx_ulr_and_save_crops(
    *,
    settings: Settings,
    repo: Repository,
    raw_doc_bytes: bytes,
    doc_sha256: str,
    subject: str,
    title: str,
    educational_level: str | None,
    doc_name: str,
) -> UlrDocument:
    vs = load_diagram_vision_settings(settings)
    sections = extract_docx_structure(raw_doc_bytes, doc_sha256, max_dim=vs.diagram_max_crop_dim)
    crops_dir = vs.crops_dir(settings)
    crops_dir.mkdir(parents=True, exist_ok=True)

    ulr_pages: list[UlrPageSummary] = []
    ulr_sections: list[UlrSection] = []
    ulr_blocks: list[UlrTextBlock] = []
    ulr_tables: list[UlrTable] = []
    ulr_figures: list[UlrFigure] = []

    for sec in sections:
        sec_id = f"sec-{sec.section_index}"
        block_ids: list[str] = []
        for p_idx, para in enumerate(sec.paragraphs, start=1):
            bid = f"{sec_id}-p{p_idx}"
            block_ids.append(bid)
            ulr_blocks.append(
                UlrTextBlock(
                    id=bid,
                    kind="heading" if p_idx == 1 else "paragraph",
                    text=para,
                    section_id=sec_id,
                    provenance=Provenance(
                        page=sec.section_index,
                        method="heuristic",
                        origin="source",
                        confidence=0.98,
                    ),
                )
            )
        for t_idx, rows in enumerate(sec.tables, start=1):
            headers = rows[0] if rows else []
            body = rows[1:] if len(rows) > 1 else []
            ulr_tables.append(
                UlrTable(
                    id=f"{sec_id}-tbl{t_idx}",
                    headers=headers,
                    rows=body,
                    provenance=Provenance(
                        page=sec.section_index,
                        method="heuristic",
                        origin="source",
                        confidence=0.95,
                    ),
                )
            )
        for cand in sec.candidates:
            stored_name = f"{cand.crop_hash}.png"
            target = crops_dir / stored_name
            if not target.is_file():
                target.write_bytes(cand.crop_png)
            repo.save_diagram_crop(
                doc_sha256=cand.doc_sha256,
                diagram_id=cand.diagram_id,
                page=cand.page,
                source_type=cand.source_type,
                section_label=cand.caption or cand.section_label,
                bbox=cand.bbox,
                detection_method=cand.detection_method,
                detection_confidence=cand.detection_confidence,
                crop_hash=cand.crop_hash,
                crop_stored_name=stored_name,
                vector_summary_json=None,
            )
            ulr_figures.append(
                UlrFigure(
                    id=cand.diagram_id,
                    reference_label=cand.caption or cand.section_label or cand.diagram_id,
                    caption=cand.caption,
                    image_count=1,
                    provenance=Provenance(
                        page=cand.page,
                        method="pymupdf-image",
                        origin="source",
                        confidence=cand.detection_confidence,
                    ),
                )
            )
        ulr_sections.append(
            UlrSection(
                id=sec_id,
                title=sec.section_label,
                page_start=sec.section_index,
                page_end=sec.section_index,
                block_ids=block_ids,
                provenance=Provenance(
                    page=sec.section_index,
                    method="heuristic",
                    origin="source",
                    confidence=0.98,
                ),
            )
        )
        ulr_pages.append(
            UlrPageSummary(
                page=sec.section_index,
                method="heuristic",
                selectable_chars=sum(len(p) for p in sec.paragraphs),
                image_count=len(sec.candidates),
                confidence=0.98,
                text_preview=(sec.paragraphs[0][:140] if sec.paragraphs else sec.section_label),
            )
        )
    return UlrDocument(
        subject=subject,
        title=title,
        educational_level=educational_level,
        pdf_sha256=doc_sha256,
        original_filename=doc_name,
        original_file_preserved=True,
        pages=ulr_pages,
        sections=ulr_sections,
        text_blocks=ulr_blocks,
        tables=ulr_tables,
        figures=ulr_figures,
    )


def process_and_save_chapter(
    *,
    settings: Settings,
    repo: Repository,
    subject: str,
    title: str,
    educational_level: str | None,
    doc_name: str,
    doc_suffix: str,
    doc_media_type: str,
    raw_doc_bytes: bytes,
    pdf_bytes: bytes | None,
    notes_file: tuple[str, str, bytes, str] | None,
    ocr_language: str | None,
    on_progress: ProgressCallback | None = None,
    owner_hash: str | None = None,
    text: str | None = None,
) -> ChapterDetail:
    """Saves a chapter from a PDF (`pdf_bytes`) or, for TXT/MD/DOCX, from plain `text`."""
    files_dir = settings.files_dir
    files_dir.mkdir(parents=True, exist_ok=True)
    pdf_sha256 = hashlib.sha256(raw_doc_bytes).hexdigest()
    if pdf_bytes is not None:
        extracted = extract_chapter_ulr(
            pdf_bytes,
            subject=subject,
            title=title,
            educational_level=educational_level,
            original_filename=doc_name,
            settings=settings,
            repo=repo,
            ocr_language=ocr_language,
            on_progress=on_progress,
        )
        chunks: list[tuple[ChunkSource, TextChunk]] = [
            ("pdf", c) for c in chunk_pages(extracted.pages)
        ]
        ulr = extracted.ulr.model_copy(update={"pdf_sha256": pdf_sha256})
        kind: ChapterFileKind = "pdf"
    else:
        chunks = [("notes", c) for c in chunk_notes(text or "")]
        if not chunks:
            raise UnreadablePdfError("No readable text was found in this document.")
        if doc_suffix == ".docx":
            ulr = _build_docx_ulr_and_save_crops(
                settings=settings,
                repo=repo,
                raw_doc_bytes=raw_doc_bytes,
                doc_sha256=pdf_sha256,
                subject=subject,
                title=title,
                educational_level=educational_level,
                doc_name=doc_name,
            )
        else:
            ulr = None
        kind = "notes"

    new_files = [
        NewFile(
            kind=kind,
            filename=doc_name,
            stored_name=store_file(files_dir, raw_doc_bytes, doc_suffix),
            media_type=doc_media_type,
            size_bytes=len(raw_doc_bytes),
        )
    ]

    if notes_file is not None:
        notes_name, notes_suffix, notes_bytes, notes_text = notes_file
        chunks.extend(("notes", c) for c in chunk_notes(notes_text))
        new_files.append(
            NewFile(
                kind="notes",
                filename=notes_name,
                stored_name=store_file(files_dir, notes_bytes, notes_suffix),
                media_type="text/markdown" if notes_suffix == ".md" else "text/plain",
                size_bytes=len(notes_bytes),
            )
        )

    chapter_id = repo.create_chapter(
        subject, title, pdf_sha256, new_files, chunks, ulr=ulr, owner_hash=owner_hash
    )
    if pdf_bytes is not None:
        if on_progress is not None:
            on_progress(0, 0, "diagrams", 0)
        analyze_figures(settings, repo, pdf_bytes, pdf_sha256, ulr)
    detail = repo.chapter_detail(chapter_id)
    if detail is None:
        raise ValueError("Chapter not found after save.")
    return detail


async def translate_chapter(
    repo: Repository,
    detail: ChapterDetail,
    translator: TranslationProvider,
    limiter: BoundedSlotLimiter,
    on_progress: ProgressCallback,
) -> tuple[int, int]:
    """Translates non-English chunks to English, keeping the original. (translated, flagged)."""
    todo = [(c, lang) for c in detail.chunks if (lang := detect_language(c.text))]
    flagged = 0
    for done, (chunk, language) in enumerate(todo, start=1):
        on_progress(done, len(todo), "translating", 0)
        async with limiter.slot(BACKGROUND):
            english = await translator.translate(chunk.text, language)
        missing = kept_tokens_missing(chunk.text, english)
        flagged += bool(missing)
        repo.set_chunk_translation(
            chunk.id,
            english,
            chunk.text,
            language,
            needs_review=bool(missing),
            translated_by=translator.name,
        )
    return len(todo), flagged


_STAGE_VERBS = {
    "ocr": "Running local OCR",
    "structuring": "Structuring lesson",
    "translating": "Translating to English with the local model",
    "diagrams": "Analysing diagrams",
}


async def run_upload_job(
    *,
    job_id: str,
    jobs: UploadJobStore,
    ocr_semaphore: asyncio.Semaphore,
    settings: Settings,
    repo: Repository,
    subject: str,
    title: str,
    educational_level: str | None,
    doc_name: str,
    doc_suffix: str,
    doc_media_type: str,
    raw_doc_bytes: bytes,
    pdf_bytes: bytes | None,
    notes_file: tuple[str, str, bytes, str] | None,
    ocr_language: str | None,
    owner_hash: str | None = None,
    text: str | None = None,
    translator: TranslationProvider | None = None,
    llm_limiter: BoundedSlotLimiter | None = None,
) -> None:
    def report(current_page: int, total_pages: int, stage: str, ocr_pages: int) -> None:
        verb = _STAGE_VERBS.get(stage, "Reading document")
        jobs.update(
            job_id,
            status="processing",
            stage=stage,
            current_page=current_page,
            total_pages=total_pages,
            ocr_pages=ocr_pages,
            message=f"{verb} ({current_page}/{total_pages})...",
        )

    try:
        jobs.update(job_id, status="processing", stage="reading", message="Processing document...")
        async with ocr_semaphore:
            detail = await asyncio.to_thread(
                process_and_save_chapter,
                settings=settings,
                repo=repo,
                subject=subject,
                title=title,
                educational_level=educational_level,
                doc_name=doc_name,
                doc_suffix=doc_suffix,
                doc_media_type=doc_media_type,
                raw_doc_bytes=raw_doc_bytes,
                pdf_bytes=pdf_bytes,
                notes_file=notes_file,
                ocr_language=ocr_language,
                on_progress=report,
                owner_hash=owner_hash,
                text=text,
            )
        pages = detail.ulr_summary.total_pages if detail.ulr_summary else 0
        ocr_pages = detail.ulr_summary.ocr_pages if detail.ulr_summary else 0
        message = f"Ready ({pages} pages, {ocr_pages} OCR)."
        if translator is not None and llm_limiter is not None:
            try:
                translated, flagged = await translate_chapter(
                    repo, detail, translator, llm_limiter, report
                )
                if translated:
                    message += f" Translated {translated} passage(s) to English"
                    message += f", {flagged} need checking." if flagged else "."
            except (TranslationUnavailableError, TutorBusyError) as error:
                message += f" Kept in the original language: translation failed ({error})"
            detail = repo.chapter_detail(detail.id) or detail
        jobs.update(
            job_id,
            status="done",
            stage="done",
            current_page=pages,
            total_pages=pages,
            ocr_pages=ocr_pages,
            message=message,
            chapter_id=detail.id,
            chapter=detail,
        )
    except UnreadablePdfError as error:
        jobs.update(job_id, status="error", stage="error", error=str(error), message=str(error))
    except Exception as error:  # noqa: BLE001 - report clean error to polling client
        jobs.update(
            job_id,
            status="error",
            stage="error",
            error=f"Upload failed: {error}",
            message="Processing failed.",
        )


def delete_documents(repo: Repository, settings: Settings, chapter_ids: list[int]) -> int:
    """Deletes chapters and their stored files; returns how many were deleted."""
    deleted = 0
    for chapter_id in chapter_ids:
        stored = repo.delete_chapter(chapter_id)
        if stored is None:
            continue
        deleted += 1
        for name in stored:
            (settings.files_dir / Path(name).name).unlink(missing_ok=True)
    return deleted
