"""PyMuPDF ULR extraction and local Tesseract OCR pipeline."""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path

import pymupdf

from saha_server.config import Settings
from saha_server.pdf import UnreadablePdfError
from saha_server.repository import CachedPageOcr, Repository
from saha_server.ulr import (
    BoundingBox,
    ExtractionMethod,
    Provenance,
    TextBlockKind,
    UlrDiagramComponent,
    UlrDocument,
    UlrEquation,
    UlrFigure,
    UlrLearningObjective,
    UlrPageSummary,
    UlrQuestion,
    UlrQuestionKind,
    UlrRelationship,
    UlrSection,
    UlrTable,
    UlrTextBlock,
)

OCR_LANGUAGE_RE = re.compile(r"^[a-z]{3}(?:\+[a-z]{3})*$")
_LIST_PREFIX_RE = re.compile(r"^(?:[•\-\u2013\u2014*]|\(?[a-zA-Z0-9]{1,3}[.)])\s+\S")
_NUMBERED_HEADING_RE = re.compile(
    r"^(?:\d+\.\d+(?:\.\d+)*|(?:chapter|unit|section|part|अध्याय)\s+[ivxlcdm0-9]+)\b",
    re.IGNORECASE,
)
_OBJECTIVE_HEADER_RE = re.compile(
    r"^(?:learning\s+objectives?|objectives?|what\s+you\s+will\s+learn|"
    r"in\s+this\s+chapter(?:\s+you\s+will\s+learn)?)\b",
    re.IGNORECASE,
)
_OBJECTIVE_LINE_RE = re.compile(
    r"^(?:students\s+will\s+be\s+able\s+to|you\s+will\s+learn|objective\s*:|"
    r"after\s+studying\s+this\s+(?:chapter|unit|lesson))",
    re.IGNORECASE,
)
_FIGURE_RE = re.compile(
    r"^(?:fig(?:ure)?|diagram|circuit|chart|graph)\s*\.?\s*(\d+(?:\.\d+)*)\b[:.\-\s]*(.*)",
    re.IGNORECASE,
)
_QUESTION_PREFIX_RE = re.compile(
    r"^(?:q(?:uestion)?\.?\s*\d+|प्रश्न\s*\d+|\d+[.)])\s+(.+)",
    re.IGNORECASE,
)
_QUESTION_VERB_RE = re.compile(
    r"^(?:calculate|find|determine|define|state|explain|describe|why|what|how|compare|"
    r"draw|list|distinguish|show\s+that|prove\s+that|write)\b",
    re.IGNORECASE,
)
_EXERCISE_SECTION_RE = re.compile(r"\b(?:exercises?|questions?|practice|अभ्यास)\b", re.IGNORECASE)
_EXAMPLE_PREFIX_RE = re.compile(r"^(?:example|उदाहरण)\s*\d*", re.IGNORECASE)
_ACTIVITY_PREFIX_RE = re.compile(r"^(?:activity|क्रियाकलाप)\s*\d*", re.IGNORECASE)
_MATH_UNICODE_RE = re.compile(r"[≈∝∑∫√±\u00d7÷≤≥≠²³]")
_MATH_OP_RE = re.compile(r"[+\-*/\u00d7÷^√]")
_URL_RE = re.compile(r"https?://", re.IGNORECASE)
_RELATION_CLAUSE_RE = re.compile(
    r"\bshowing\s+([^.;]+)|\bbetween\s+([A-Za-z0-9\s\-]{2,30}?)\s+and\s+([A-Za-z0-9\s\-]{2,30})",
    re.IGNORECASE,
)

ProgressCallback = Callable[[int, int, str, int], None]
OcrTsvRunner = Callable[[bytes, str, int, float], str]


class OcrToolUnavailableError(RuntimeError):
    """Tesseract binary or language data is unavailable locally."""


class OcrExecutionError(RuntimeError):
    """Tesseract failed or timed out while processing a scanned page."""


@dataclass(frozen=True)
class _ExtractedLine:
    text: str
    block_num: int
    par_num: int
    font_size: float
    is_bold: bool
    confidence: float
    bbox: tuple[float, float, float, float] | None


@dataclass(frozen=True)
class _OcrCachedLine:
    block_num: int
    par_num: int
    x0: float
    y0: float
    x1: float
    y1: float
    confidence: float
    text: str


@dataclass(frozen=True)
class PdfExtractionResult:
    pages: list[str]
    ulr: UlrDocument


def normalize_ocr_language(value: str) -> str:
    """Validate and normalize Tesseract language codes such as 'eng' or 'eng+hin'."""
    cleaned = value.strip().lower()
    if not OCR_LANGUAGE_RE.fullmatch(cleaned):
        raise ValueError("OCR language must be 3-letter codes (e.g. 'eng', 'hin', 'eng+hin').")
    return cleaned


def installed_ocr_languages() -> list[str]:
    """Tesseract language packs on this server (3-letter codes), or [] without Tesseract."""
    binary = shutil.which("tesseract")
    if binary is None:
        return []
    try:
        proc = subprocess.run(  # noqa: S603 - fixed binary and argument
            [binary, "--list-langs"], capture_output=True, text=True, timeout=5.0, check=False
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    langs = (line.strip() for line in proc.stdout.splitlines()[1:])
    return sorted(lang for lang in langs if re.fullmatch(r"[a-z]{3}", lang))


def install_hint(language: str) -> str:
    return (
        f"The '{language}' OCR language pack is not installed on the school server."
        f" Fedora: sudo dnf install tesseract-langpack-{language}."
        f" Debian or Docker: apt-get install tesseract-ocr-{language}."
    )


_SAFE_NAME_RE = re.compile(r"[^\w.\- ()]+")

_UPLOAD_TYPES: dict[str, str] = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


def safe_filename(raw: str | None, default: str = "upload.pdf") -> str:
    """Strip path segments and unsafe characters while keeping a readable extension."""
    base = Path(raw or default).name.replace("\x00", "")
    cleaned = _SAFE_NAME_RE.sub("_", base).strip(". ")
    if not cleaned:
        return default
    return cleaned[:120]


def validate_upload_signature(
    filename: str,
    data: bytes,
    allowed_suffixes: set[str],
) -> tuple[str, str]:
    """Verify file extension AND binary/text magic signature; return (suffix, media_type)."""
    suffix = Path(filename).suffix.lower()
    if suffix not in allowed_suffixes:
        raise UnreadablePdfError(f"Unsupported file type '{suffix or 'unknown'}'.")
    media_type = _UPLOAD_TYPES[suffix]
    if suffix == ".pdf":
        if b"%PDF-" not in data[:1024]:
            raise UnreadablePdfError(
                "This file could not be read as a valid PDF (%PDF- signature missing)."
            )
        return suffix, media_type
    if suffix == ".png":
        if not data.startswith(b"\x89PNG\r\n\x1a\n"):
            raise UnreadablePdfError("The file header is not a valid PNG image.")
        try:
            doc = pymupdf.open(stream=data, filetype="png")
            doc.close()
        except (RuntimeError, ValueError, pymupdf.FileDataError) as err:
            raise UnreadablePdfError("This PNG image could not be decoded.") from err
        return suffix, media_type
    if suffix in {".jpg", ".jpeg"}:
        if not data.startswith(b"\xff\xd8\xff"):
            raise UnreadablePdfError("The file header is not a valid JPEG image.")
        try:
            doc = pymupdf.open(stream=data, filetype="jpeg")
            doc.close()
        except (RuntimeError, ValueError, pymupdf.FileDataError) as err:
            raise UnreadablePdfError("This JPEG image could not be decoded.") from err
        return suffix, media_type
    if suffix == ".docx":
        if not data.startswith(b"PK\x03\x04"):
            raise UnreadablePdfError("The file header is not a valid DOCX document.")
        return suffix, media_type
    if b"\x00" in data:
        raise UnreadablePdfError("Text or Markdown files cannot contain binary data.")
    try:
        data.decode("utf-8")
    except UnicodeDecodeError as err:
        raise UnreadablePdfError("Notes must be saved as UTF-8 text.") from err
    return suffix, media_type


def image_to_single_page_pdf(image_bytes: bytes, filetype: str) -> bytes:
    """Convert a validated PNG/JPEG textbook page image losslessly into a 1-page PDF for ULR/OCR."""
    try:
        img_doc = pymupdf.open(stream=image_bytes, filetype=filetype)
        try:
            pdf_bytes = bytes(img_doc.convert_to_pdf())
        finally:
            img_doc.close()
        validate_pdf_bytes(pdf_bytes)
        return pdf_bytes
    except UnreadablePdfError:
        raise
    except (RuntimeError, ValueError, pymupdf.FileDataError) as err:
        raise UnreadablePdfError("Could not prepare this image for OCR processing.") from err


def validate_pdf_bytes(data: bytes) -> int:
    """Open a PDF with PyMuPDF and return its page count or raise UnreadablePdfError."""
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except (RuntimeError, ValueError, pymupdf.FileDataError) as error:
        raise UnreadablePdfError("This file could not be read as a PDF.") from error
    try:
        if doc.needs_pass:
            raise UnreadablePdfError("This PDF is password-protected.")
        if doc.page_count == 0:
            raise UnreadablePdfError("This PDF has no pages.")
        return doc.page_count
    finally:
        doc.close()


def _run_tesseract_tsv(
    png_bytes: bytes,
    language: str,
    dpi: int,
    timeout_seconds: float,
) -> str:
    lang = normalize_ocr_language(language)
    tesseract_bin = shutil.which("tesseract")
    if tesseract_bin is None:
        raise OcrToolUnavailableError(
            "Tesseract OCR is not installed on this server; original PDF preserved."
        )
    cmd = [
        tesseract_bin,
        "stdin",
        "stdout",
        "-l",
        lang,
        "--psm",
        "6",
        "--dpi",
        str(int(dpi)),
        "tsv",
    ]
    try:
        completed = subprocess.run(  # noqa: S603 - validated binary and regex-checked language code
            cmd,
            input=png_bytes,
            capture_output=True,
            timeout=timeout_seconds,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise OcrExecutionError(f"OCR timed out after {timeout_seconds:.0f}s.") from error

    if completed.returncode != 0:
        stderr = completed.stderr.decode("utf-8", errors="replace").strip()
        if "Failed loading language" in stderr or "Error opening data file" in stderr:
            raise OcrToolUnavailableError(
                f"Tesseract language pack '{lang}' is not installed locally."
            )
        detail = stderr.splitlines()[0] if stderr else f"exit status {completed.returncode}"
        raise OcrExecutionError(f"Tesseract OCR failed ({detail}).")
    return completed.stdout.decode("utf-8", errors="replace")


def _parse_tesseract_tsv(tsv_output: str, dpi: int) -> tuple[list[_OcrCachedLine], float]:
    """Parse Tesseract TSV word rows into line records scaled to PDF points."""
    scale = 72.0 / max(dpi, 1)
    grouped: dict[tuple[int, int, int], list[tuple[str, float, float, float, float, float]]] = {}
    confidences: list[float] = []

    lines = tsv_output.splitlines()
    for row in lines[1:]:
        parts = row.split("\t", maxsplit=11)
        if len(parts) < 12:
            continue
        text = parts[11].strip()
        if not text:
            continue
        try:
            block_num = int(parts[2])
            par_num = int(parts[3])
            line_num = int(parts[4])
            left = float(parts[6]) * scale
            top = float(parts[7]) * scale
            width = float(parts[8]) * scale
            height = float(parts[9]) * scale
            raw_conf = float(parts[10])
        except ValueError:
            continue
        if raw_conf < 0:
            continue
        word_conf = max(0.0, min(raw_conf / 100.0, 1.0))
        confidences.append(word_conf)
        key = (block_num, par_num, line_num)
        grouped.setdefault(key, []).append((text, left, top, left + width, top + height, word_conf))

    parsed_lines: list[_OcrCachedLine] = []
    for key in sorted(grouped):
        words = grouped[key]
        joined = " ".join(w[0] for w in words).strip()
        if not joined:
            continue
        x0 = min(w[1] for w in words)
        y0 = min(w[2] for w in words)
        x1 = max(w[3] for w in words)
        y1 = max(w[4] for w in words)
        avg_conf = sum(w[5] for w in words) / len(words)
        parsed_lines.append(
            _OcrCachedLine(
                block_num=key[0],
                par_num=key[1],
                x0=round(x0, 2),
                y0=round(y0, 2),
                x1=round(x1, 2),
                y1=round(y1, 2),
                confidence=round(avg_conf, 4),
                text=joined,
            )
        )

    mean_confidence = round(sum(confidences) / len(confidences), 4) if confidences else 0.0
    return parsed_lines, mean_confidence


def _extract_selectable_lines(page: pymupdf.Page) -> tuple[list[_ExtractedLine], float]:
    """Read text lines and dominant body font size from a PDF page via PyMuPDF."""
    raw_dict = page.get_text("dict")
    blocks = raw_dict.get("blocks", [])
    extracted: list[_ExtractedLine] = []
    size_weights: dict[float, int] = {}

    for block_idx, block in enumerate(blocks):
        if block.get("type") != 0:
            continue
        for line_idx, line in enumerate(block.get("lines", [])):
            spans = line.get("spans", [])
            parts: list[str] = []
            max_size = 0.0
            bold = False
            for span in spans:
                span_text = str(span.get("text", ""))
                if not span_text.strip():
                    parts.append(span_text)
                    continue
                parts.append(span_text)
                size = float(span.get("size", 11.0))
                rounded = round(size, 1)
                size_weights[rounded] = size_weights.get(rounded, 0) + len(span_text.strip())
                max_size = max(max_size, size)
                flags = int(span.get("flags", 0))
                font_name = str(span.get("font", "")).lower()
                if (flags & 16) or "bold" in font_name:
                    bold = True

            cleaned = " ".join("".join(parts).split())
            if not cleaned:
                continue
            bbox_raw = line.get("bbox")
            bbox = (
                (
                    max(0.0, float(bbox_raw[0])),
                    max(0.0, float(bbox_raw[1])),
                    max(0.0, float(bbox_raw[2])),
                    max(0.0, float(bbox_raw[3])),
                )
                if bbox_raw and len(bbox_raw) == 4
                else None
            )
            extracted.append(
                _ExtractedLine(
                    text=cleaned,
                    block_num=block_idx,
                    par_num=line_idx,
                    font_size=max_size or 11.0,
                    is_bold=bold,
                    confidence=1.0,
                    bbox=bbox,
                )
            )

    body_size = max(size_weights.items(), key=lambda item: item[1])[0] if size_weights else 11.0
    return extracted, body_size


def _group_paragraphs(lines: list[_ExtractedLine], from_ocr: bool) -> list[list[_ExtractedLine]]:
    """Group ordered lines into logical paragraphs/headings/items."""
    if not lines:
        return []
    groups: list[list[_ExtractedLine]] = []
    current: list[_ExtractedLine] = [lines[0]]

    for line in lines[1:]:
        prev = current[-1]
        same_block = (
            (line.block_num == prev.block_num and line.par_num == prev.par_num)
            if from_ocr
            else (line.block_num == prev.block_num)
        )
        starts_new = (
            _LIST_PREFIX_RE.match(line.text) is not None
            or _FIGURE_RE.match(line.text) is not None
            or _looks_like_equation(line.text)
            or _looks_like_equation(prev.text)
            or abs(line.font_size - prev.font_size) >= 1.8
            or line.is_bold != prev.is_bold
        )
        if not from_ocr and same_block and prev.bbox and line.bbox:
            line_height = max(prev.bbox[3] - prev.bbox[1], prev.font_size, 8.0)
            vertical_gap = line.bbox[1] - prev.bbox[3]
            if vertical_gap > line_height * 0.75:
                starts_new = True
        if not same_block:
            starts_new = True

        if starts_new:
            groups.append(current)
            current = [line]
        else:
            current.append(line)
    groups.append(current)
    return groups


def _looks_like_equation(text: str) -> bool:
    stripped = text.strip()
    if (
        len(stripped) < 3
        or len(stripped) > 140
        or stripped.endswith("?")
        or _URL_RE.search(stripped)
    ):
        return False
    if _OBJECTIVE_HEADER_RE.match(stripped) or _FIGURE_RE.match(stripped):
        return False
    if _MATH_UNICODE_RE.search(stripped) and re.search(r"[0-9A-Za-z]", stripped):
        return True
    if "=" not in stripped:
        return False
    lhs, _, rhs = stripped.partition("=")
    lhs_clean, rhs_clean = lhs.strip(), rhs.strip()
    if not lhs_clean or not rhs_clean:
        return False
    if len(lhs_clean.split()) > 3 or not re.search(r"[0-9A-Za-z]", lhs_clean):
        return False
    if _MATH_OP_RE.search(rhs_clean):
        return len(rhs_clean.split()) <= 12
    return len(rhs_clean.split()) <= 5 and bool(re.search(r"[0-9A-Za-z]", rhs_clean))


def _is_heading_group(
    group_text: str,
    group_lines: list[_ExtractedLine],
    body_size: float,
    from_ocr: bool,
) -> tuple[bool, int]:
    if len(group_text) > 120 or len(group_text.splitlines()) > 2 or group_text.endswith("?"):
        return False, 3
    if _looks_like_equation(group_text) or _FIGURE_RE.match(group_text):
        return False, 3
    if _LIST_PREFIX_RE.match(group_text):
        return False, 3
    avg_size = sum(line.font_size for line in group_lines) / len(group_lines)
    all_bold = all(line.is_bold for line in group_lines)
    if not from_ocr and body_size > 0:
        ratio = avg_size / body_size
        if ratio >= 1.38:
            return True, 1
        if ratio >= 1.18:
            return True, 2
        if all_bold and len(group_text.split()) <= 10 and not group_text.endswith("."):
            return True, 3
    if _NUMBERED_HEADING_RE.match(group_text) and len(group_text.split()) <= 10:
        level = 1 if group_text.lower().startswith(("chapter", "unit", "अध्याय")) else 2
        return True, level
    if (
        len(group_text.split()) <= 8
        and group_text.isupper()
        and any(c.isalpha() for c in group_text)
    ):
        return True, 1
    return False, 3


def _looks_like_question(text: str, section_title: str | None) -> tuple[bool, UlrQuestionKind]:
    cleaned = text.strip()
    if len(cleaned) < 5:
        return False, "inline"
    in_exercises = bool(section_title and _EXERCISE_SECTION_RE.search(section_title))
    if _EXAMPLE_PREFIX_RE.match(cleaned):
        return True, "example"
    if _ACTIVITY_PREFIX_RE.match(cleaned):
        return True, "activity"
    if cleaned.endswith("?") and len(cleaned) <= 320:
        return True, "exercise" if in_exercises else "inline"
    match = _QUESTION_PREFIX_RE.match(cleaned)
    if match:
        tail = match.group(1).strip()
        if tail.endswith("?") or _QUESTION_VERB_RE.match(tail):
            return True, "exercise" if in_exercises else "inline"
    if in_exercises and _QUESTION_VERB_RE.match(cleaned) and len(cleaned) <= 320:
        return True, "exercise"
    return False, "inline"


def _union_bbox(lines: list[_ExtractedLine]) -> BoundingBox | None:
    boxes = [line.bbox for line in lines if line.bbox is not None]
    if not boxes:
        return None
    return BoundingBox(
        x0=round(min(b[0] for b in boxes), 2),
        y0=round(min(b[1] for b in boxes), 2),
        x1=round(max(b[2] for b in boxes), 2),
        y1=round(max(b[3] for b in boxes), 2),
    )


def _extract_tables(page: pymupdf.Page, page_number: int) -> list[UlrTable]:
    tables: list[UlrTable] = []
    try:
        found = page.find_tables()
    except (RuntimeError, ValueError):
        return tables
    for idx, tab in enumerate(found.tables, start=1):
        try:
            raw_rows = tab.extract()
        except (RuntimeError, ValueError):
            continue
        cleaned_rows: list[list[str]] = []
        for row in raw_rows:
            cells = [" ".join(str(cell or "").split()) for cell in row]
            if any(cells):
                cleaned_rows.append(cells)
        if not cleaned_rows:
            continue
        headers = cleaned_rows[0]
        body_rows = cleaned_rows[1:]
        total_cells = sum(len(r) for r in cleaned_rows)
        empty_cells = sum(1 for r in cleaned_rows for c in r if not c)
        sparse = total_cells > 0 and (empty_cells / total_cells) > 0.4
        bbox_raw = getattr(tab, "bbox", None)
        bbox = (
            BoundingBox(
                x0=round(max(0.0, float(bbox_raw[0])), 2),
                y0=round(max(0.0, float(bbox_raw[1])), 2),
                x1=round(max(0.0, float(bbox_raw[2])), 2),
                y1=round(max(0.0, float(bbox_raw[3])), 2),
            )
            if bbox_raw and len(bbox_raw) == 4
            else None
        )
        tables.append(
            UlrTable(
                id=f"p{page_number}-t{idx}",
                headers=headers,
                rows=body_rows,
                provenance=Provenance(
                    page=page_number,
                    method="pymupdf-table",
                    origin="source",
                    confidence=0.6 if sparse else 0.88,
                    uncertain=sparse or not body_rows,
                    uncertainty_reason=(
                        "Table layout partially detected; verify rows against original PDF."
                        if sparse or not body_rows
                        else None
                    ),
                    bbox=bbox,
                ),
            )
        )
    return tables


def _extract_figure_relations(
    fig: UlrFigure,
    caption_text: str,
    provenance: Provenance,
    components: list[UlrDiagramComponent],
    relationships: list[UlrRelationship],
) -> None:
    """Record explicit component labels named in a figure caption, flagged as derived/uncertain."""
    match = _RELATION_CLAUSE_RE.search(caption_text)
    if match is None:
        return
    if match.group(2) and match.group(3):
        raw_labels = [match.group(2).strip(), match.group(3).strip()]
        relation_name = "related_to"
    else:
        listing = match.group(1) or ""
        raw_labels = [
            part.strip(" .:")
            for part in re.split(r",|\band\b", listing)
            if 2 <= len(part.strip(" .:()")) <= 36
        ]
        relation_name = "depicts_with"
    if len(raw_labels) < 2:
        return
    created_ids: list[str] = []
    for idx, label in enumerate(raw_labels[:6], start=1):
        comp_id = f"{fig.id}-c{idx}"
        components.append(
            UlrDiagramComponent(
                id=comp_id,
                figure_id=fig.id,
                label=label,
                provenance=provenance.model_copy(
                    update={
                        "origin": "derived",
                        "uncertain": True,
                        "confidence": min(provenance.confidence, 0.55),
                        "uncertainty_reason": (
                            "Extracted from caption text only; visual diagram verification needed."
                        ),
                    }
                ),
            )
        )
        created_ids.append(comp_id)
    fig.component_ids.extend(created_ids)
    for idx in range(len(created_ids) - 1):
        relationships.append(
            UlrRelationship(
                id=f"{fig.id}-r{idx + 1}",
                figure_id=fig.id,
                source_id=created_ids[idx],
                target_id=created_ids[idx + 1],
                relation=relation_name,
                provenance=provenance.model_copy(
                    update={
                        "origin": "derived",
                        "uncertain": True,
                        "confidence": min(provenance.confidence, 0.5),
                        "uncertainty_reason": (
                            "Caption-derived relationship only; verify diagram connections."
                        ),
                    }
                ),
            )
        )


def _needs_ocr(
    selectable_chars: int,
    image_count: int,
    drawing_count: int,
    min_chars: int,
) -> bool:
    if selectable_chars >= min_chars:
        return False
    return image_count > 0 or drawing_count > 5


def _cached_lines_to_extracted(cached: CachedPageOcr) -> list[_ExtractedLine]:
    raw = json.loads(cached.blocks_json)
    lines: list[_ExtractedLine] = []
    for entry in raw:
        item = _OcrCachedLine(**entry)
        height = max(item.y1 - item.y0, 10.0)
        lines.append(
            _ExtractedLine(
                text=item.text,
                block_num=item.block_num,
                par_num=item.par_num,
                font_size=height,
                is_bold=False,
                confidence=item.confidence,
                bbox=(item.x0, item.y0, item.x1, item.y1),
            )
        )
    return lines


def extract_chapter_ulr(
    data: bytes,
    *,
    subject: str,
    title: str,
    original_filename: str,
    settings: Settings,
    educational_level: str | None = None,
    repo: Repository | None = None,
    ocr_language: str | None = None,
    on_progress: ProgressCallback | None = None,
    ocr_runner: OcrTsvRunner | None = None,
) -> PdfExtractionResult:
    """Open a PDF with PyMuPDF, OCR scanned pages with Tesseract, and build a ULR document."""
    lang = normalize_ocr_language(ocr_language or settings.ocr_language)
    pdf_sha256 = hashlib.sha256(data).hexdigest()

    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except (RuntimeError, ValueError, pymupdf.FileDataError) as error:
        raise UnreadablePdfError("This file could not be read as a PDF.") from error

    try:
        if doc.needs_pass:
            raise UnreadablePdfError("This PDF is password-protected.")
        if doc.page_count == 0:
            raise UnreadablePdfError("This PDF has no pages.")

        total_pages = doc.page_count
        runner = ocr_runner or _run_tesseract_tsv
        page_texts: list[str] = []
        pages_summary: list[UlrPageSummary] = []
        text_blocks: list[UlrTextBlock] = []
        sections: list[UlrSection] = []
        learning_objectives: list[UlrLearningObjective] = []
        equations: list[UlrEquation] = []
        tables: list[UlrTable] = []
        figures: list[UlrFigure] = []
        diagram_components: list[UlrDiagramComponent] = []
        relationships: list[UlrRelationship] = []
        questions: list[UlrQuestion] = []
        warnings: list[str] = []

        current_section: UlrSection | None = None
        in_objectives_section = False
        ocr_pages_count = 0

        for page_index in range(total_pages):
            page_num = page_index + 1
            page = doc[page_index]
            selectable_lines, body_size = _extract_selectable_lines(page)
            selectable_text = "\n".join(line.text for line in selectable_lines)
            selectable_chars = len("".join(selectable_text.split()))
            image_count = len(page.get_images(full=True))
            drawing_count = len(page.get_drawings())

            ocr_applied = False
            ocr_cached = False
            page_uncertain = False
            page_uncertainty_reason: str | None = None
            page_confidence = 1.0 if selectable_chars > 0 else 0.0
            page_method: ExtractionMethod = "pymupdf-text" if selectable_chars > 0 else "empty"
            page_lines = selectable_lines

            if _needs_ocr(selectable_chars, image_count, drawing_count, settings.ocr_min_chars):
                if on_progress is not None:
                    on_progress(page_num, total_pages, "ocr", ocr_pages_count)
                if not settings.ocr_enabled:
                    page_method = "pymupdf-image"
                    page_uncertain = True
                    page_uncertainty_reason = "Scanned page detected, but local OCR is disabled."
                    page_confidence = 0.25 if selectable_chars > 0 else 0.0
                else:
                    pix = page.get_pixmap(
                        dpi=settings.ocr_dpi, colorspace=pymupdf.csRGB, alpha=False
                    )
                    png_bytes = pix.tobytes("png")
                    page_sha256 = hashlib.sha256(png_bytes).hexdigest()
                    cache_key = f"{page_sha256}:{lang}:{settings.ocr_dpi}"
                    cached_ocr = repo.get_ocr_cache(cache_key) if repo is not None else None
                    if cached_ocr is not None:
                        ocr_lines = _cached_lines_to_extracted(cached_ocr)
                        ocr_applied = True
                        ocr_cached = True
                        ocr_pages_count += 1
                        page_method = "tesseract-ocr"
                        page_confidence = cached_ocr.confidence
                        page_uncertain = cached_ocr.uncertain
                        page_uncertainty_reason = cached_ocr.uncertainty_reason
                        if ocr_lines or selectable_chars == 0:
                            page_lines = ocr_lines
                    else:
                        try:
                            tsv = runner(
                                png_bytes,
                                lang,
                                settings.ocr_dpi,
                                settings.ocr_timeout_seconds,
                            )
                            parsed_ocr, mean_conf = _parse_tesseract_tsv(tsv, settings.ocr_dpi)
                            ocr_applied = True
                            ocr_pages_count += 1
                            page_method = "tesseract-ocr"
                            page_confidence = mean_conf
                            if not parsed_ocr:
                                page_uncertain = True
                                page_uncertainty_reason = (
                                    "OCR produced no readable text from the scanned page."
                                )
                            elif mean_conf < settings.ocr_uncertain_confidence:
                                page_uncertain = True
                                page_uncertainty_reason = (
                                    f"Low OCR confidence ({mean_conf:.0%});"
                                    " verify against the original PDF."
                                )
                            entry = CachedPageOcr(
                                text="\n".join(line.text for line in parsed_ocr),
                                confidence=mean_conf,
                                uncertain=page_uncertain,
                                uncertainty_reason=page_uncertainty_reason,
                                blocks_json=json.dumps([asdict(line) for line in parsed_ocr]),
                            )
                            if repo is not None:
                                repo.put_ocr_cache(
                                    cache_key, page_sha256, lang, settings.ocr_dpi, entry
                                )
                            ocr_lines = _cached_lines_to_extracted(entry)
                            if ocr_lines or selectable_chars == 0:
                                page_lines = ocr_lines
                        except (OcrToolUnavailableError, OcrExecutionError) as err:
                            page_method = "pymupdf-image"
                            page_uncertain = True
                            page_uncertainty_reason = str(err)
                            page_confidence = 0.0
                            if str(err) not in warnings:
                                warnings.append(str(err))
            else:
                if on_progress is not None:
                    on_progress(page_num, total_pages, "reading", ocr_pages_count)
                if page_method == "empty":
                    page_uncertain = True
                    page_uncertainty_reason = "Empty page: no selectable text or images found."

            # Tables (from vector/selectable PDF geometry).
            page_tables = _extract_tables(page, page_num)
            tables.extend(page_tables)

            # Group ordered lines into structured elements.
            groups = _group_paragraphs(page_lines, from_ocr=ocr_applied)
            page_chunk_parts: list[str] = []
            page_figures_found = 0

            for g_idx, group_lines in enumerate(groups, start=1):
                group_text = " ".join(line.text for line in group_lines).strip()
                if not group_text:
                    continue
                page_chunk_parts.append(group_text)

                group_conf = (
                    round(
                        sum(line.confidence for line in group_lines) / len(group_lines),
                        4,
                    )
                    if ocr_applied
                    else 1.0
                )
                base_prov = Provenance(
                    page=page_num,
                    method=page_method,
                    origin="source",
                    confidence=group_conf,
                    uncertain=ocr_applied and group_conf < settings.ocr_uncertain_confidence,
                    uncertainty_reason=(
                        f"Low OCR confidence ({group_conf:.0%}) on this block."
                        if ocr_applied and group_conf < settings.ocr_uncertain_confidence
                        else None
                    ),
                    bbox=_union_bbox(group_lines),
                    language=lang if ocr_applied else None,
                    cached=ocr_cached,
                )

                is_heading, level = _is_heading_group(
                    group_text, group_lines, body_size, ocr_applied
                )
                if is_heading:
                    in_objectives_section = bool(_OBJECTIVE_HEADER_RE.match(group_text))
                    section_id = f"sec-{len(sections) + 1}"
                    block_id = f"p{page_num}-b{g_idx}"
                    text_blocks.append(
                        UlrTextBlock(
                            id=block_id,
                            kind="heading",
                            text=group_text,
                            section_id=section_id,
                            level=level,
                            provenance=base_prov,
                        )
                    )
                    current_section = UlrSection(
                        id=section_id,
                        title=group_text,
                        level=level,
                        page_start=page_num,
                        page_end=page_num,
                        block_ids=[block_id],
                        provenance=base_prov.model_copy(
                            update={
                                "origin": "derived",
                                "method": "heuristic",
                                "uncertainty_reason": None,
                            }
                        ),
                    )
                    sections.append(current_section)
                    continue

                if current_section is None:
                    sec_id = f"sec-{len(sections) + 1}"
                    current_section = UlrSection(
                        id=sec_id,
                        title=title,
                        level=1,
                        page_start=page_num,
                        page_end=page_num,
                        block_ids=[],
                        provenance=Provenance(
                            page=page_num,
                            method="heuristic",
                            origin="derived",
                            confidence=0.8,
                        ),
                    )
                    sections.append(current_section)
                else:
                    current_section.page_end = max(current_section.page_end, page_num)

                # Determine block kind.
                fig_match = _FIGURE_RE.match(group_text)
                block_kind: TextBlockKind = "paragraph"
                if fig_match is not None:
                    block_kind = "caption"
                elif _LIST_PREFIX_RE.match(group_text):
                    block_kind = "list_item"

                block_id = f"p{page_num}-b{g_idx}"
                text_blocks.append(
                    UlrTextBlock(
                        id=block_id,
                        kind=block_kind,
                        text=group_text,
                        section_id=current_section.id,
                        provenance=base_prov,
                    )
                )
                current_section.block_ids.append(block_id)

                if in_objectives_section or _OBJECTIVE_LINE_RE.match(group_text):
                    learning_objectives.append(
                        UlrLearningObjective(
                            id=f"p{page_num}-lo{len(learning_objectives) + 1}",
                            text=group_text,
                            provenance=base_prov,
                        )
                    )

                if _looks_like_equation(group_text):
                    symbolic = ocr_applied or any(ch in group_text for ch in "^/_²³√∫∑")
                    equations.append(
                        UlrEquation(
                            id=f"p{page_num}-eq{len(equations) + 1}",
                            raw_text=group_text,
                            normalized=" ".join(group_text.split()),
                            provenance=base_prov.model_copy(
                                update={
                                    "confidence": min(base_prov.confidence, 0.72),
                                    "uncertain": True if symbolic else base_prov.uncertain,
                                    "uncertainty_reason": (
                                        "Equation extracted from PDF/OCR text;"
                                        " verify notation against original PDF."
                                        if symbolic or base_prov.uncertain
                                        else None
                                    ),
                                }
                            ),
                        )
                    )

                if fig_match is not None:
                    page_figures_found += 1
                    fig_id = f"p{page_num}-fig{page_figures_found}"
                    fig = UlrFigure(
                        id=fig_id,
                        reference_label=f"Fig. {fig_match.group(1)}",
                        caption=group_text,
                        image_count=image_count,
                        provenance=base_prov.model_copy(
                            update={
                                "confidence": min(base_prov.confidence, 0.75),
                                "uncertain": True,
                                "uncertainty_reason": (
                                    "Figure caption extracted; visual layout is not parsed."
                                    " Compare with original PDF."
                                ),
                            }
                        ),
                    )
                    _extract_figure_relations(
                        fig, group_text, fig.provenance, diagram_components, relationships
                    )
                    figures.append(fig)

                is_question, q_kind = _looks_like_question(group_text, current_section.title)
                if is_question:
                    questions.append(
                        UlrQuestion(
                            id=f"p{page_num}-q{len(questions) + 1}",
                            prompt=group_text,
                            kind=q_kind,
                            provenance=base_prov,
                        )
                    )

            # Embedded images without a caption (not already covered by an OCR'd full scan).
            if image_count > 0 and page_figures_found == 0 and not ocr_applied:
                figures.append(
                    UlrFigure(
                        id=f"p{page_num}-fig-img",
                        reference_label=f"Embedded figure on page {page_num}",
                        caption=None,
                        image_count=image_count,
                        provenance=Provenance(
                            page=page_num,
                            method="pymupdf-image",
                            origin="source",
                            confidence=0.45,
                            uncertain=True,
                            uncertainty_reason=(
                                "Embedded image detected without parsed caption or diagram text;"
                                " inspect original PDF."
                            ),
                        ),
                    )
                )

            # Include table content in chunk text if selectable line extraction missed any rows.
            joined_page_text = "\n\n".join(page_chunk_parts)
            for tab in page_tables:
                table_flat = " | ".join(tab.headers)
                if table_flat and table_flat not in joined_page_text:
                    row_lines = [table_flat, *(" | ".join(r) for r in tab.rows)]
                    joined_page_text = (
                        f"{joined_page_text}\n\n" + "\n".join(row_lines)
                        if joined_page_text
                        else "\n".join(row_lines)
                    )

            page_texts.append(joined_page_text)
            preview = joined_page_text[:180].strip()
            pages_summary.append(
                UlrPageSummary(
                    page=page_num,
                    method=page_method,
                    selectable_chars=selectable_chars,
                    ocr_applied=ocr_applied,
                    ocr_cached=ocr_cached,
                    ocr_language=lang if ocr_applied else None,
                    image_count=image_count,
                    confidence=round(page_confidence, 4),
                    uncertain=page_uncertain,
                    uncertainty_reason=page_uncertainty_reason,
                    text_preview=preview,
                )
            )

        if any(p.uncertain for p in pages_summary):
            uncertain_nums = ", ".join(str(p.page) for p in pages_summary if p.uncertain)
            warnings.append(
                f"Pages {uncertain_nums} have uncertain extraction or OCR;"
                " keep the original PDF for comparison."
            )
        if any(eq.provenance.uncertain for eq in equations):
            warnings.append(
                "Some extracted equations may contain uncertain symbols;"
                " verify against the original PDF."
            )
        if figures:
            warnings.append(
                "Figures and diagrams are preserved in the original PDF;"
                " extraction captures references and captions only."
            )

        if on_progress is not None:
            on_progress(total_pages, total_pages, "structuring", ocr_pages_count)

        ulr_doc = UlrDocument(
            subject=subject,
            title=title,
            educational_level=educational_level.strip()[:60] if educational_level else None,
            pdf_sha256=pdf_sha256,
            original_filename=original_filename,
            original_file_preserved=True,
            ocr_language=lang if ocr_pages_count > 0 else None,
            pages=pages_summary,
            learning_objectives=learning_objectives,
            sections=sections,
            text_blocks=text_blocks,
            equations=equations,
            tables=tables,
            figures=figures,
            diagram_components=diagram_components,
            relationships=relationships,
            questions=questions,
            warnings=warnings,
        )
        return PdfExtractionResult(pages=page_texts, ulr=ulr_doc)
    finally:
        doc.close()
