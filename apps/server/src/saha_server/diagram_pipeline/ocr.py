"""Stage C: Local OCR on extracted diagram crops using OpenCV preprocessing + Tesseract."""

from __future__ import annotations

import logging
import re
import shutil
import subprocess
from functools import cache

import cv2
import numpy as np

from saha_server.schemas import DiagramOcrResult, DiagramOcrToken
from saha_server.ulr_extractor import (
    OcrExecutionError,
    OcrToolUnavailableError,
    OcrTsvRunner,
    normalize_ocr_language,
)

log = logging.getLogger(__name__)

_NOISE_PUNCT_RE = re.compile(r"^[|`~_\\/\-+=.,;:'\"]+$")


@cache
def tesseract_version() -> str:
    """Detect installed Tesseract version string or return 'unavailable'."""
    binary = shutil.which("tesseract")
    if binary is None:
        return "unavailable"
    try:
        proc = subprocess.run(  # noqa: S603 - fixed binary + argument
            [binary, "--version"], capture_output=True, text=True, timeout=3.0, check=False
        )
        first = proc.stdout.splitlines()[0].strip() if proc.stdout else ""
        return first or "tesseract"
    except (OSError, subprocess.SubprocessError):
        return "tesseract"


def _run_tesseract_psm(
    png_bytes: bytes,
    language: str,
    dpi: int,
    timeout_seconds: float,
    *,
    psm: int = 11,
) -> str:
    lang = normalize_ocr_language(language)
    binary = shutil.which("tesseract")
    if binary is None:
        raise OcrToolUnavailableError("Tesseract OCR is not installed on this server.")
    cmd = [
        binary,
        "stdin",
        "stdout",
        "-l",
        lang,
        "--psm",
        str(int(psm)),
        "--dpi",
        str(int(dpi)),
        "tsv",
    ]
    try:
        completed = subprocess.run(  # noqa: S603 - validated binary and regex-checked language
            cmd,
            input=png_bytes,
            capture_output=True,
            timeout=timeout_seconds,
            check=False,
        )
    except subprocess.TimeoutExpired as err:
        raise OcrExecutionError(f"OCR timed out after {timeout_seconds:.0f}s.") from err

    if completed.returncode != 0:
        stderr = completed.stderr.decode("utf-8", errors="replace").strip()
        if "Failed loading language" in stderr or "Error opening data file" in stderr:
            raise OcrToolUnavailableError(f"Tesseract language pack '{lang}' is not installed.")
        detail = stderr.splitlines()[0] if stderr else f"exit status {completed.returncode}"
        raise OcrExecutionError(f"Tesseract OCR failed ({detail}).")
    return completed.stdout.decode("utf-8", errors="replace")


def _preprocess_upscaled(
    gray: np.ndarray, *, target_min_width: int = 1000
) -> tuple[bytes, int, int, int]:
    """Upscale and contrast-normalize grayscale image with padding; return (png, w, h, pad)."""
    h, w = gray.shape[:2]
    scale = max(2.0, target_min_width / max(w, 1)) if w < target_min_width else 1.5
    scale = min(scale, 3.5)
    nw = max(1, round(w * scale))
    nh = max(1, round(h * scale))
    up = cv2.resize(gray, (nw, nh), interpolation=cv2.INTER_CUBIC)
    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
    norm = clahe.apply(up)
    pad = 24
    padded = cv2.copyMakeBorder(norm, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=255)
    ok, enc = cv2.imencode(".png", padded)
    if not ok:
        raise OcrExecutionError("Failed to encode preprocessed OCR crop.")
    return enc.tobytes(), nw, nh, pad


def _preprocess_wire_filtered(gray: np.ndarray) -> tuple[bytes, int, int, int]:
    """Suppress large wires/frames/boxes so scattered labels like V, R1, R2 read cleanly."""
    h, w = gray.shape[:2]
    scale = 2.5 if max(w, h) < 900 else 1.5
    nw = max(1, round(w * scale))
    nh = max(1, round(h * scale))
    up = cv2.resize(gray, (nw, nh), interpolation=cv2.INTER_CUBIC)
    _, bw = cv2.threshold(up, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    num, labels, stats, _ = cv2.connectedComponentsWithStats(bw)
    clean = np.full_like(up, 255)
    for idx in range(1, num):
        cw = int(stats[idx, 2])
        ch = int(stats[idx, 3])
        area = int(stats[idx, 4])
        if cw > nw * 0.24 or ch > nh * 0.24 or area > 4500 or area < 8:
            continue
        clean[labels == idx] = up[labels == idx]
    pad = 24
    padded = cv2.copyMakeBorder(clean, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=255)
    ok, enc = cv2.imencode(".png", padded)
    if not ok:
        raise OcrExecutionError("Failed to encode wire-filtered OCR crop.")
    return enc.tobytes(), nw, nh, pad


def _parse_tsv_words(
    tsv: str,
    *,
    img_w: int,
    img_h: int,
    pad: int,
) -> list[DiagramOcrToken]:
    tokens: list[DiagramOcrToken] = []
    iw = float(max(img_w, 1))
    ih = float(max(img_h, 1))
    for row in tsv.splitlines()[1:]:
        parts = row.split("\t", maxsplit=11)
        if len(parts) < 12:
            continue
        text = " ".join(parts[11].split()).strip()
        if not text:
            continue
        try:
            left = float(parts[6]) - pad
            top = float(parts[7]) - pad
            width = float(parts[8])
            height = float(parts[9])
            raw_conf = float(parts[10])
        except ValueError:
            continue
        if raw_conf < 0:
            continue
        conf = max(0.0, min(raw_conf / 100.0, 1.0))
        if _NOISE_PUNCT_RE.fullmatch(text) and conf < 0.85:
            continue
        x0 = max(0.0, min(100.0, (left / iw) * 100.0))
        y0 = max(0.0, min(100.0, (top / ih) * 100.0))
        x1 = max(x0, min(100.0, ((left + width) / iw) * 100.0))
        y1 = max(y0, min(100.0, ((top + height) / ih) * 100.0))
        tokens.append(
            DiagramOcrToken(
                text=text,
                x0=round(x0, 2),
                y0=round(y0, 2),
                x1=round(x1, 2),
                y1=round(y1, 2),
                confidence=round(conf, 4),
                line_index=0,
                source="tesseract",
            )
        )
    return tokens


def _overlap_ratio(a: DiagramOcrToken, b: DiagramOcrToken) -> float:
    ix0 = max(a.x0, b.x0)
    iy0 = max(a.y0, b.y0)
    ix1 = min(a.x1, b.x1)
    iy1 = min(a.y1, b.y1)
    if ix1 <= ix0 or iy1 <= iy0:
        return 0.0
    inter = (ix1 - ix0) * (iy1 - iy0)
    area_a = max((a.x1 - a.x0) * (a.y1 - a.y0), 1e-4)
    area_b = max((b.x1 - b.x0) * (b.y1 - b.y0), 1e-4)
    return inter / max(min(area_a, area_b), 1e-4)


def _merge_and_order_tokens(candidates: list[DiagramOcrToken]) -> list[DiagramOcrToken]:
    """Deduplicate overlapping multi-pass tokens and sort into reading order."""
    kept: list[DiagramOcrToken] = []
    # Prefer native pdf-text first, then higher alphanumeric content + confidence.
    ranked = sorted(
        candidates,
        key=lambda t: (
            1 if t.source == "pdf-text" else 0,
            1 if re.search(r"[A-Za-z0-9\u03a9]", t.text) else 0,
            t.confidence,
            len(t.text),
        ),
        reverse=True,
    )
    for tok in ranked:
        if any(_overlap_ratio(tok, existing) > 0.55 for existing in kept):
            continue
        kept.append(tok)

    # Assign reading-order line_index based on vertical band grouping.
    kept.sort(key=lambda t: (round(t.y0 / 4.5), t.x0))
    ordered: list[DiagramOcrToken] = []
    current_line = 0
    last_y: float | None = None
    for tok in kept:
        mid_y = (tok.y0 + tok.y1) / 2.0
        if last_y is None or abs(mid_y - last_y) > 4.0:
            current_line += 1
            last_y = mid_y
        ordered.append(tok.model_copy(update={"line_index": current_line}))
    return ordered


def run_diagram_ocr(
    crop_png: bytes,
    *,
    language: str = "eng",
    dpi: int = 220,
    timeout_seconds: float = 30.0,
    native_spans: list[DiagramOcrToken] | None = None,
    ocr_runner: OcrTsvRunner | None = None,
) -> DiagramOcrResult:
    """Run local OCR on the diagram crop, keeping extracted text separate from AI output."""
    engine = tesseract_version()
    arr = np.frombuffer(crop_png, dtype=np.uint8)
    gray = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
    if gray is None and ocr_runner is None:
        return DiagramOcrResult(
            engine=engine,
            status="failed",
            mean_confidence=0.0,
            raw_text="",
            tokens=list(native_spans or []),
            error="Could not decode diagram crop image for OCR.",
        )

    try:
        all_tokens: list[DiagramOcrToken] = list(native_spans or [])
        if ocr_runner is not None:
            w = int(gray.shape[1]) if gray is not None else 600
            h = int(gray.shape[0]) if gray is not None else 400
            tsv = ocr_runner(crop_png, language, dpi, timeout_seconds)
            all_tokens.extend(_parse_tsv_words(tsv, img_w=w, img_h=h, pad=0))
        elif gray is not None:
            up_png, uw, uh, upad = _preprocess_upscaled(gray)
            tsv_sparse = _run_tesseract_psm(up_png, language, dpi, timeout_seconds, psm=11)
            all_tokens.extend(_parse_tsv_words(tsv_sparse, img_w=uw, img_h=uh, pad=upad))

            wire_png, ww, wh, wpad = _preprocess_wire_filtered(gray)
            tsv_wire = _run_tesseract_psm(wire_png, language, dpi, timeout_seconds, psm=6)
            all_tokens.extend(_parse_tsv_words(tsv_wire, img_w=ww, img_h=wh, pad=wpad))

        merged = _merge_and_order_tokens(all_tokens)
        ocr_only = [t for t in merged if t.source == "tesseract"]
        mean_conf = (
            round(sum(t.confidence for t in ocr_only) / len(ocr_only), 4)
            if ocr_only
            else (1.0 if merged else 0.0)
        )
        # Reconstruct reading-order lines.
        lines_map: dict[int, list[str]] = {}
        for tok in merged:
            lines_map.setdefault(tok.line_index, []).append(tok.text)
        raw_text = "\n".join(" ".join(lines_map[idx]) for idx in sorted(lines_map))
        return DiagramOcrResult(
            engine=engine,
            status="ok" if merged else "empty",
            mean_confidence=mean_conf,
            raw_text=raw_text,
            tokens=merged,
        )
    except OcrToolUnavailableError as err:
        log.warning("Diagram OCR unavailable: %s", err)
        return DiagramOcrResult(
            engine="unavailable",
            status="unavailable",
            mean_confidence=0.0,
            raw_text="\n".join(s.text for s in (native_spans or [])),
            tokens=list(native_spans or []),
            error=str(err),
        )
    except OcrExecutionError as err:
        log.warning("Diagram OCR execution failed: %s", err)
        return DiagramOcrResult(
            engine=engine,
            status="failed",
            mean_confidence=0.0,
            raw_text="\n".join(s.text for s in (native_spans or [])),
            tokens=list(native_spans or []),
            error=str(err),
        )
