"""The document as it looks: PDF pages & DOCX sections with hoverable sentence/diagram regions.

A student scrolls the real pages; hovering a sentence reads that sentence, hovering or clicking a
diagram shows its real local OCR/vision analysis. Only fast candidate extraction runs at upload;
vision inference runs asynchronously per visible page via DiagramJobManager.
"""

from __future__ import annotations

import logging
import re

import pymupdf

from saha_server.config import Settings
from saha_server.diagram_config import load_diagram_vision_settings
from saha_server.diagram_pipeline.extractor import (
    extract_docx_structure,
    extract_pdf_diagram_candidates,
)
from saha_server.repository import Repository, StoredDiagramCrop
from saha_server.schemas import Diagram, DiagramAnalysisStatus, PageLayout, PageRegion
from saha_server.ulr import UlrDocument

log = logging.getLogger(__name__)
PAGE_DPI = 110
_SENTENCE_END = re.compile(r"[.!?;]$")
_NOT_AN_END = {"fig.", "e.g.", "i.e.", "no.", "eq.", "vs.", "etc."}
_BOLD = 16  # PyMuPDF span flag

_ACTIVE_STATUSES: frozenset[DiagramAnalysisStatus] = frozenset(
    {
        "queued",
        "rendering_page",
        "detecting_diagram",
        "extracting_labels",
        "running_local_vision",
        "building_relationships",
        "validating_results",
    }
)


def _name(label: str) -> str:
    return label.split(",")[0].split("(")[0].strip()


def describe_diagram(diagram: Diagram) -> str:
    """Plain-language summary of what is in the diagram and whether connections are verified."""
    if diagram.status in _ACTIVE_STATUSES:
        stage = diagram.status.replace("_", " ")
        return f"Diagram: {diagram.title}. Local analysis in progress ({stage})."
    if diagram.status in {"model_unavailable", "ocr_unavailable", "failed"}:
        detail = diagram.error_message or diagram.summary
        return f"Diagram: {diagram.title}. {detail}".strip()

    nodes = {n.id: n for n in diagram.nodes}
    parts = ", ".join(
        _name(n.label) + ("" if n.verified else " (label not verified)") for n in diagram.nodes
    )
    joined: list[str] = []
    pending: list[str] = []
    for edge in diagram.edges:
        a, b = nodes.get(edge.source), nodes.get(edge.target)
        if a is None or b is None:
            continue
        pair = f"{_name(a.label)} to {_name(b.label)}"
        is_verified = (
            edge.verified
            and a.verified
            and b.verified
            and edge.verification_status in {None, "teacher_verified", "visually_verified"}
        )
        (joined if is_verified else pending).append(pair)

    base = (
        diagram.explanation.narrative
        if diagram.explanation and diagram.explanation.narrative
        else diagram.summary
    )
    text = f"Diagram: {diagram.title}. {base}".strip()
    if parts:
        text += f" Parts: {parts}."
    if joined:
        text += f" Connections: {'; '.join(joined)}."
    if pending:
        text += f" Not verified, check with a teacher: {'; '.join(pending)}."
    if diagram.uncertainties:
        text += f" Uncertain: {'; '.join(diagram.uncertainties[:2])}."
    return text


def _figure_rects(page: pymupdf.Page) -> list[pymupdf.Rect]:
    """Fallback geometric rects when a preverified fixture diagram has no stored crop bbox."""
    rects: list[pymupdf.Rect] = []
    page_area = max(1.0, page.rect.get_area())
    for img in page.get_images(full=True):
        rects.extend(page.get_image_rects(img[0]))
    drawings = [
        d["rect"] for d in page.get_drawings() if 0 < d["rect"].get_area() < 0.85 * page_area
    ]
    if drawings:
        box = pymupdf.Rect(drawings[0])
        for r in drawings[1:]:
            box |= r
        if 0.02 * page_area < box.get_area() < 0.85 * page_area:
            rects.append(box)
    return rects


def analyze_figures(
    settings: Settings,
    repo: Repository,
    pdf_bytes: bytes,
    pdf_sha256: str,
    ulr: UlrDocument | None,
) -> int:
    """Fast Stage A/B crop detection on initial figure pages; vision runs on view."""
    if not settings.auto_analyze_diagrams:
        return 0
    vs = load_diagram_vision_settings(settings)
    pages_set: set[int] = set()
    if ulr is not None:
        pages_set |= {f.provenance.page for f in ulr.figures}
        pages_set |= {p.page for p in ulr.pages if p.image_count > 0}
    if not pages_set:
        pages_set = {1}

    known = {c.page for c in repo.list_diagram_crops(pdf_sha256)}
    # Cap upload-time extraction to the first 2 figure pages so uploads never stall.
    target_pages = sorted(pages_set - known)[:2]
    if not target_pages:
        return 0

    candidates = extract_pdf_diagram_candidates(
        pdf_bytes,
        pdf_sha256,
        page_numbers=target_pages,
        dpi=vs.diagram_crop_dpi,
        max_dim=vs.diagram_max_crop_dim,
    )
    crops_dir = vs.crops_dir(settings)
    crops_dir.mkdir(parents=True, exist_ok=True)
    saved_count = 0
    for cand in candidates:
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
            vector_summary_json=(
                cand.vector_summary.to_json() if cand.vector_summary is not None else None
            ),
        )
        saved_count += 1
    return saved_count


def _region(
    kind: str,
    rect: pymupdf.Rect,
    page: pymupdf.Rect,
    text: str,
    *,
    diagram_id: str | None = None,
    status: DiagramAnalysisStatus | None = None,
    needs_review: bool = False,
) -> PageRegion:
    return PageRegion(
        kind="diagram" if kind == "diagram" else "sentence",
        x0=max(0.0, min(1.0, rect.x0 / page.width)),
        y0=max(0.0, min(1.0, rect.y0 / page.height)),
        x1=max(0.0, min(1.0, rect.x1 / page.width)),
        y1=max(0.0, min(1.0, rect.y1 / page.height)),
        text=text,
        diagram_id=diagram_id,
        status=status,
        needs_review=needs_review,
    )


def _heading_lines(page: pymupdf.Page) -> set[tuple[int, int]]:
    """(block, line) keys of lines set in bold or a larger size than the body text."""
    spans: list[tuple[tuple[int, int], float, bool]] = []
    for block in page.get_text("dict")["blocks"]:
        for line_no, line in enumerate(block.get("lines", [])):
            for span in line["spans"]:
                if span["text"].strip():
                    bold = bool(span["flags"] & _BOLD)
                    spans.append(((block["number"], line_no), span["size"], bold))
    if not spans:
        return set()
    body = sorted(size for _, size, _ in spans)[len(spans) // 2]
    return {key for key, size, bold in spans if bold or size > body * 1.1}


def _sentence_regions(page: pymupdf.Page) -> list[PageRegion]:
    """Words in reading order -> sentences; one box per line a sentence spans."""
    regions: list[PageRegion] = []
    words: list[str] = []
    boxes: dict[tuple[int, int], pymupdf.Rect] = {}

    def flush() -> None:
        text = " ".join(words)
        regions.extend(_region("sentence", r, page.rect, text) for r in boxes.values())
        words.clear()
        boxes.clear()

    headings = _heading_lines(page)
    last: pymupdf.Rect | None = None
    last_heading = False
    for x0, y0, x1, y1, word, block, line, _ in page.get_text("words", sort=True):
        rect = pymupdf.Rect(x0, y0, x1, y1)
        heading = (block, line) in headings
        gap = last is not None and rect.y0 - last.y1 > 0.6 * last.height
        if words and (gap or heading != last_heading):
            flush()
        last, last_heading = rect, heading
        key = (block, line)
        boxes[key] = boxes[key] | rect if key in boxes else rect
        words.append(word)
        if _SENTENCE_END.search(word) and word.lower() not in _NOT_AN_END:
            flush()
    if words:
        flush()
    return regions


def page_layouts(
    pdf_bytes: bytes,
    diagrams: list[Diagram],
    *,
    crops: list[StoredDiagramCrop] | None = None,
) -> list[PageLayout]:
    """Sentence regions and diagram regions per PDF page, as fractions of the page size."""
    out: list[PageLayout] = []
    crops_by_id = {c.diagram_id: c for c in (crops or [])}
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        for index, page in enumerate(doc, start=1):
            regions = _sentence_regions(page)
            page_diags = [d for d in diagrams if d.page == index]
            rects: list[pymupdf.Rect] | None = None
            for i, diagram in enumerate(page_diags):
                bbox = diagram.bbox
                if bbox is None and diagram.id in crops_by_id:
                    bbox = crops_by_id[diagram.id].bbox
                if bbox is not None and bbox.x1 <= 1.01 and bbox.y1 <= 1.01:
                    regions.append(
                        PageRegion(
                            kind="diagram",
                            x0=max(0.0, min(1.0, bbox.x0)),
                            y0=max(0.0, min(1.0, bbox.y0)),
                            x1=max(0.0, min(1.0, bbox.x1)),
                            y1=max(0.0, min(1.0, bbox.y1)),
                            text=describe_diagram(diagram),
                            diagram_id=diagram.id,
                            status=diagram.status,
                            needs_review=diagram.needs_review,
                        )
                    )
                else:
                    if rects is None:
                        rects = _figure_rects(page)
                    rect = rects[i] if i < len(rects) else page.rect
                    regions.append(
                        _region(
                            "diagram",
                            rect,
                            page.rect,
                            describe_diagram(diagram),
                            diagram_id=diagram.id,
                            status=diagram.status,
                            needs_review=diagram.needs_review,
                        )
                    )
            out.append(
                PageLayout(
                    number=index,
                    width=page.rect.width,
                    height=page.rect.height,
                    regions=regions,
                    kind="pdf",
                    diagrams=page_diags,
                )
            )
    finally:
        doc.close()
    return out


def docx_page_layouts(
    docx_bytes: bytes,
    doc_sha256: str,
    diagrams: list[Diagram],
    *,
    max_dim: int = 1280,
) -> list[PageLayout]:
    """Structured sections, tables, and embedded diagram regions for a DOCX chapter."""
    sections = extract_docx_structure(docx_bytes, doc_sha256, max_dim=max_dim)
    out: list[PageLayout] = []
    for sec in sections:
        sec_diags = [d for d in diagrams if d.page == sec.section_index]
        out.append(
            PageLayout(
                number=sec.section_index,
                width=800.0,
                height=600.0,
                regions=[],
                kind="docx",
                section_label=sec.section_label,
                paragraphs=sec.paragraphs,
                tables=sec.tables,
                diagrams=sec_diags,
            )
        )
    return out


def render_page(pdf_bytes: bytes, number: int) -> bytes:
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        if number < 1 or number > doc.page_count:
            raise ValueError("No such page.")
        return bytes(doc[number - 1].get_pixmap(dpi=PAGE_DPI, alpha=False).tobytes("png"))
    finally:
        doc.close()
