"""DiagramExtractor: converts textbook diagrams into navigable, evidence-backed graphs.

Implementations:
- PreVerifiedGraph (simulated, test/fixture mode only): hand-checked graphs from
  fixtures/diagrams/*.json, matched to chapters by PDF SHA-256. Never used in production or
  when DIAGRAM != 'preverified'.
- OcrDiagramExtractor (DIAGRAM=ocr, simulated=False): real local multi-stage pipeline
  (PyMuPDF/DOCX + OpenCV + local Tesseract OCR + local Ollama Qwen3-VL vision model).
- GeminiVisionDiagramExtractor (DIAGRAM=gemini, simulated=False): optional cloud vision proposal
  only when explicitly configured with GEMINI_API_KEY, always cross-checked by local OCR.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import re
import ssl
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Protocol

import pymupdf
from pydantic import BaseModel, ValidationError

from saha_server.config import Settings
from saha_server.diagram_config import DiagramVisionSettings, load_diagram_vision_settings
from saha_server.diagram_pipeline.extractor import (
    ExtractedCandidate,
    extract_pdf_diagram_candidates,
)
from saha_server.diagram_pipeline.ocr import run_diagram_ocr
from saha_server.diagram_pipeline.topology import build_and_validate_diagram
from saha_server.diagram_pipeline.vision import HttpJsonFn, analyze_with_local_vision_sync
from saha_server.repository import now_iso
from saha_server.schemas import (
    Diagram,
    DiagramDomain,
    DiagramEdge,
    DiagramNode,
    ProviderStatus,
)
from saha_server.ulr_extractor import OcrTsvRunner

log = logging.getLogger(__name__)


class _DiagramFile(BaseModel):
    pdf_sha256: str
    diagrams: list[Diagram]


class _VisionProposal(BaseModel):
    title: str
    summary: str
    domain: DiagramDomain = "circuit"
    nodes: list[DiagramNode]
    edges: list[DiagramEdge] = []


class DiagramExtractor(Protocol):
    name: str
    simulated: bool

    @property
    def status(self) -> ProviderStatus: ...

    def diagrams_for(self, pdf_sha256: str | None) -> list[Diagram]: ...


class PreVerifiedGraph:
    """Fixture-backed graphs for deterministic tests only (simulated=True)."""

    name = "Pre-verified graph"
    simulated = True

    def __init__(self, by_pdf: dict[str, list[Diagram]]) -> None:
        self.by_pdf = by_pdf

    @classmethod
    def from_dir(cls, directory: Path) -> PreVerifiedGraph:
        by_pdf: dict[str, list[Diagram]] = {}
        for path in sorted(directory.glob("*.json")):
            try:
                parsed = _DiagramFile.model_validate(json.loads(path.read_text(encoding="utf-8")))
            except (ValidationError, json.JSONDecodeError):
                log.exception("Skipping invalid diagram file %s", path)
                continue
            by_pdf.setdefault(parsed.pdf_sha256, []).extend(parsed.diagrams)
        return cls(by_pdf)

    @property
    def status(self) -> ProviderStatus:
        return ProviderStatus(kind="diagram", name=self.name, simulated=self.simulated)

    def diagrams_for(self, pdf_sha256: str | None) -> list[Diagram]:
        return self.by_pdf.get(pdf_sha256, []) if pdf_sha256 else []


def _norm_tokens(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", text.lower()))


def cross_check_diagram_with_ocr(
    diagram: Diagram,
    ocr_tokens: list[tuple[str, float]],
    *,
    confidence_threshold: float = 0.80,
) -> Diagram:
    """Verify proposed node labels against local OCR tokens; flag < threshold or mismatches."""
    ocr_blob = " ".join(tok for tok, _ in ocr_tokens)
    ocr_set = _norm_tokens(ocr_blob)

    checked_nodes: list[DiagramNode] = []
    unverified_ids: set[str] = set()

    for node in diagram.nodes:
        conf = node.confidence if node.confidence is not None else 0.75
        ocr_text = node.ocr_text
        mismatch = False

        if ocr_tokens:
            wanted = _norm_tokens(f"{node.label} {node.label_short}")
            matched = [(tok, c) for tok, c in ocr_tokens if _norm_tokens(tok) & wanted]
            if matched:
                ocr_text = " ".join(tok for tok, _ in matched[:4])
                ocr_conf = sum(c for _, c in matched) / len(matched)
                conf = round(min(conf, ocr_conf), 4)
            elif node.label_short and not (_norm_tokens(node.label_short) & ocr_set):
                mismatch = True
                ocr_text = ocr_text or "(not confirmed by OCR)"

        if (
            node.ocr_text
            and _norm_tokens(node.ocr_text)
            and node.label_short
            and not (_norm_tokens(node.ocr_text) & _norm_tokens(f"{node.label} {node.label_short}"))
        ):
            mismatch = True

        passed = (conf >= confidence_threshold) and not mismatch
        if not passed:
            unverified_ids.add(node.id)
        checked_nodes.append(
            node.model_copy(
                update={
                    "ocr_text": ocr_text,
                    "confidence": round(conf, 4),
                    "verified": passed and node.verified,
                    "verification_state": (
                        "teacher-verified" if (passed and node.verified) else "ocr-checked"
                    ),
                }
            )
        )

    checked_edges: list[DiagramEdge] = []
    for edge in diagram.edges:
        edge_conf = edge.confidence if edge.confidence is not None else 0.75
        edge_ok = (
            edge.verified
            and edge_conf >= confidence_threshold
            and edge.source not in unverified_ids
            and edge.target not in unverified_ids
        )
        checked_edges.append(
            edge.model_copy(
                update={
                    "confidence": round(edge_conf, 4),
                    "verified": edge_ok,
                    "verification_state": "teacher-verified" if edge_ok else "ocr-checked",
                }
            )
        )

    return diagram.model_copy(
        update={
            "nodes": checked_nodes,
            "edges": checked_edges,
            "origin": "ocr-checked",
        }
    )


def _call_gemini_vision(
    png_bytes: bytes,
    *,
    api_key: str,
    model: str,
    page: int,
    timeout: float = 30.0,
) -> _VisionProposal | None:
    """Ask optional Gemini Vision for a structured diagram graph JSON. Never logs api_key."""
    b64_img = base64.b64encode(png_bytes).decode("ascii")
    prompt = (
        f"Analyse this educational textbook diagram from page {page}. "
        "Return ONLY valid JSON with keys: title, summary, domain ('circuit'|'optics'|'graph'), "
        "nodes ({id, kind, label, label_short, x, y, verified: false, page, detail, confidence}), "
        "and edges ({id, source, target, connection_type, direction, "
        "confidence, verified: false}). "
        "Never guess unreadable labels; lower confidence (<0.8) instead."
    )
    payload: dict[str, Any] = {
        "contents": [
            {
                "parts": [
                    {"text": prompt},
                    {"inline_data": {"mime_type": "image/png", "data": b64_img}},
                ]
            }
        ],
        "generationConfig": {"response_mime_type": "application/json"},
    }
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model}:generateContent?key={api_key}"
    )
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:  # noqa: S310
            body = json.loads(resp.read().decode("utf-8"))
        text = body["candidates"][0]["content"]["parts"][0]["text"]
        return _VisionProposal.model_validate_json(text)
    except (urllib.error.URLError, KeyError, IndexError, ValidationError, ValueError) as err:
        log.warning("Gemini vision proposal failed cleanly (%s).", type(err).__name__)
        return None


def analyze_diagram_image(
    image_bytes: bytes,
    *,
    diagram_id: str,
    title: str,
    page: int,
    settings: Settings,
    chapter_id: int = 0,
    doc_sha256: str = "",
    caption: str | None = None,
    ocr_runner: OcrTsvRunner | None = None,
    http_fn: HttpJsonFn | None = None,
    vision_settings: DiagramVisionSettings | None = None,
) -> Diagram:
    """Run real local OCR + local Qwen3-VL vision + OpenCV relationship checks on a crop."""
    t0 = time.monotonic()
    vs = vision_settings or load_diagram_vision_settings(settings)
    crop_hash = hashlib.sha256(image_bytes).hexdigest()

    ocr_result = run_diagram_ocr(
        image_bytes,
        language=settings.ocr_language,
        dpi=vs.diagram_crop_dpi,
        timeout_seconds=settings.ocr_timeout_seconds,
        ocr_runner=ocr_runner,
    )

    if settings.diagram == "gemini" and settings.gemini_api_key:
        gemini_prop = _call_gemini_vision(
            image_bytes,
            api_key=settings.gemini_api_key,
            model=settings.gemini_model,
            page=page,
        )
        if gemini_prop is not None:
            proposed = Diagram(
                id=diagram_id,
                title=gemini_prop.title or title,
                page=page,
                summary=gemini_prop.summary,
                nodes=gemini_prop.nodes,
                edges=gemini_prop.edges,
                domain=gemini_prop.domain,
                origin="model-proposed",
                ocr=ocr_result,
            )
            ocr_pairs = [(t.text, t.confidence) for t in ocr_result.tokens]
            return cross_check_diagram_with_ocr(
                proposed,
                ocr_pairs,
                confidence_threshold=settings.diagram_confidence_threshold,
            )

    vision = analyze_with_local_vision_sync(
        image_bytes,
        vision_settings=vs,
        ollama_base_url=vs.effective_base_url(settings),
        keep_alive=settings.ollama_keep_alive,
        caption=caption or title,
        section_label=title,
        ocr_result=ocr_result,
        http_fn=http_fn,
    )
    candidate = ExtractedCandidate(
        diagram_id=diagram_id,
        doc_sha256=doc_sha256 or crop_hash,
        page=page,
        source_type="pdf",
        section_label=title,
        caption=caption or title,
        bbox=None,
        crop_png=image_bytes,
        crop_hash=crop_hash,
        detection_method="direct-image",
        detection_confidence=0.85,
        initial_domain="other",
        needs_review=False,
    )
    return build_and_validate_diagram(
        candidate=candidate,
        ocr_result=ocr_result,
        vision=vision,
        chapter_id=chapter_id,
        pipeline_version=vs.diagram_pipeline_version,
        analyzed_at=now_iso(),
        processing_ms=int((time.monotonic() - t0) * 1000),
        confidence_threshold=settings.diagram_confidence_threshold,
    )


def render_pdf_diagram_crop(pdf_bytes: bytes, page_number: int, dpi: int = 220) -> bytes:
    """Render the best detected diagram crop (or bounded page fallback) as PNG bytes."""
    cands = extract_pdf_diagram_candidates(
        pdf_bytes, hashlib.sha256(pdf_bytes).hexdigest(), page_numbers=[page_number], dpi=dpi
    )
    if cands:
        return cands[0].crop_png
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        if page_number < 1 or page_number > doc.page_count:
            raise ValueError(f"Page {page_number} out of range (1..{doc.page_count}).")
        page = doc[page_number - 1]
        pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csRGB, alpha=False)
        return bytes(pix.tobytes("png"))
    finally:
        doc.close()


class OcrDiagramExtractor:
    """Real local Vision + OCR + OpenCV diagram extractor (never falls back to demo fixtures)."""

    name = "Local Vision + OCR"
    simulated = False

    def __init__(self, fallback: PreVerifiedGraph | None = None) -> None:
        _ = fallback
        self.fallback = None

    @property
    def status(self) -> ProviderStatus:
        return ProviderStatus(kind="diagram", name=self.name, simulated=self.simulated)

    def diagrams_for(self, pdf_sha256: str | None) -> list[Diagram]:
        _ = pdf_sha256
        return []


class GeminiVisionDiagramExtractor:
    """Gemini Vision diagram extractor with local OCR cross-check (no demo fallback)."""

    name = "Gemini Vision + OCR"
    simulated = False

    def __init__(self, fallback: PreVerifiedGraph | None = None) -> None:
        _ = fallback
        self.fallback = None

    @property
    def status(self) -> ProviderStatus:
        return ProviderStatus(kind="diagram", name=self.name, simulated=self.simulated)

    def diagrams_for(self, pdf_sha256: str | None) -> list[Diagram]:
        _ = pdf_sha256
        return []


def create_diagram_extractor(settings: Settings) -> DiagramExtractor:
    match settings.diagram:
        case "preverified":
            return PreVerifiedGraph.from_dir(settings.fixtures_dir / settings.diagram_dir)
        case "ocr":
            return OcrDiagramExtractor(None)
        case "gemini":
            if settings.gemini_api_key:
                return GeminiVisionDiagramExtractor(None)
            log.warning(
                "DIAGRAM=gemini requested without GEMINI_API_KEY; using local Vision + OCR."
            )
            return OcrDiagramExtractor(None)
