"""Stage A & B: Extract actual diagram regions from PDFs, DOCX documents, and images."""

from __future__ import annotations

import hashlib
import io
import json
import re
import zipfile
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Literal
from xml.etree import ElementTree

import cv2
import numpy as np
import pymupdf

from saha_server.schemas import DiagramBox, DiagramDomain, DiagramOcrToken

_CAPTION_RE = re.compile(
    r"^\s*(?:fig(?:ure)?|diagram|circuit|chart|graph|scheme|table|illustration)\s*\.?\s*"
    r"(\d+(?:\.\d+)*|[A-Za-z0-9]+)?\s*[:.\-\u2013]?\s*(.*)",
    re.IGNORECASE,
)
_SENTENCE_RE = re.compile(r"[.?!](?:\s|$)")

_W_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_A_NS = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
_R_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_V_NS = "urn:schemas-microsoft-com:vml"
_REL_NS = "{http://schemas.openxmlformats.org/package/2006/relationships}"
_MAX_DOCX_XML = 20 * 1024 * 1024
_MAX_MEDIA_BYTES = 15 * 1024 * 1024

_DOMAIN_CUES: tuple[tuple[re.Pattern[str], DiagramDomain], ...] = (
    (
        re.compile(
            r"\b(?:circuit|resistor|battery|cell|ammeter|voltmeter|ohm|series|parallel|"
            r"switch|current|voltage|loop|diode|capacitor)\b",
            re.I,
        ),
        "circuit",
    ),
    (
        re.compile(r"\b(?:flowchart|decision|start|end|algorithm|branch|condition)\b", re.I),
        "flowchart",
    ),
    (
        re.compile(
            r"\b(?:block\s+diagram|architecture|module|subsystem|input|output|controller)\b", re.I
        ),
        "block",
    ),
    (
        re.compile(r"\b(?:process|workflow|pipeline|stage|cycle|phase|step)\b", re.I),
        "process",
    ),
    (
        re.compile(r"\b(?:network|router|switch|server|client|topology|packet|lan|node)\b", re.I),
        "network",
    ),
    (
        re.compile(r"\b(?:chart|bar\s+chart|pie\s+chart|histogram|scatter|legend)\b", re.I),
        "chart",
    ),
    (
        re.compile(r"\b(?:graph|x-axis|y-axis|slope|plot|curve|coordinate|temperature)\b", re.I),
        "graph",
    ),
    (re.compile(r"\b(?:lens|mirror|ray|focal|refract|reflect|optics)\b", re.I), "optics"),
    (
        re.compile(
            r"\b(?:cell|nucleus|membrane|heart|lung|organ|neuron|leaf|stomata|anatomy|"
            r"biological|mitochondria|chloroplast|photosynthesis)\b",
            re.I,
        ),
        "biological",
    ),
    (
        re.compile(
            r"\b(?:apparatus|multimeter|power\s+supply|color\s+code|schematic|assembly)\b",
            re.I,
        ),
        "technical",
    ),
)


@dataclass(frozen=True)
class VectorLine:
    x0: float
    y0: float
    x1: float
    y1: float
    is_curve: bool = False


@dataclass(frozen=True)
class VectorShape:
    kind: Literal["rect", "circle", "arrow"]
    x0: float
    y0: float
    x1: float
    y1: float


@dataclass
class VectorPrimitiveSummary:
    """PDF vector primitives inside a diagram crop, normalized to 0..100 crop space."""

    lines: list[VectorLine] = field(default_factory=list)
    shapes: list[VectorShape] = field(default_factory=list)

    def to_json(self) -> str:
        return json.dumps(
            {
                "lines": [
                    {
                        "x0": line.x0,
                        "y0": line.y0,
                        "x1": line.x1,
                        "y1": line.y1,
                        "is_curve": line.is_curve,
                    }
                    for line in self.lines
                ],
                "shapes": [
                    {
                        "kind": shp.kind,
                        "x0": shp.x0,
                        "y0": shp.y0,
                        "x1": shp.x1,
                        "y1": shp.y1,
                    }
                    for shp in self.shapes
                ],
            }
        )

    @classmethod
    def from_json(cls, raw: str | None) -> VectorPrimitiveSummary | None:
        if not raw:
            return None
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            return None
        return cls(
            lines=[VectorLine(**item) for item in data.get("lines", [])],
            shapes=[VectorShape(**item) for item in data.get("shapes", [])],
        )


@dataclass(frozen=True)
class ExtractedCandidate:
    diagram_id: str
    doc_sha256: str
    page: int
    source_type: Literal["pdf", "docx", "image"]
    section_label: str | None
    caption: str | None
    bbox: DiagramBox | None
    crop_png: bytes
    crop_hash: str
    detection_method: str
    detection_confidence: float
    initial_domain: DiagramDomain
    needs_review: bool
    vector_summary: VectorPrimitiveSummary | None = None
    native_text_spans: list[DiagramOcrToken] = field(default_factory=list)


@dataclass(frozen=True)
class DocxSection:
    section_index: int
    section_label: str
    paragraphs: list[str]
    tables: list[list[list[str]]]
    candidates: list[ExtractedCandidate]


def _classify_text_cues(text: str, *, has_vectors: bool = False) -> DiagramDomain:
    for pattern, domain in _DOMAIN_CUES:
        if pattern.search(text):
            return domain
    return "technical" if has_vectors else "other"


def _normalize_crop_png(png_bytes: bytes, max_dim: int = 1280) -> tuple[bytes, str]:
    """Decode/encode image as clean RGB PNG capped at max_dim, returning (bytes, sha256)."""
    arr = np.frombuffer(png_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        # Fallback through PyMuPDF for formats OpenCV may not handle directly.
        doc = pymupdf.open(stream=png_bytes)
        try:
            pix = doc[0].get_pixmap(colorspace=pymupdf.csRGB, alpha=False)
            out_bytes = bytes(pix.tobytes("png"))
        finally:
            doc.close()
        return out_bytes, hashlib.sha256(out_bytes).hexdigest()
    h, w = img.shape[:2]
    scale = min(1.0, max_dim / max(w, h, 1))
    if scale < 1.0:
        img = cv2.resize(
            img,
            (max(1, round(w * scale)), max(1, round(h * scale))),
            interpolation=cv2.INTER_AREA,
        )
    ok, encoded = cv2.imencode(".png", img)
    if not ok:
        raise ValueError("Failed to encode extracted diagram crop as PNG.")
    out_bytes = encoded.tobytes()
    return out_bytes, hashlib.sha256(out_bytes).hexdigest()


def _is_clutter_or_empty_crop(
    crop_png: bytes,
    *,
    rect: pymupdf.Rect | None = None,
    page_rect: pymupdf.Rect | None = None,
) -> bool:
    """Reject tiny icons, divider strips, corner stamps/logos, solid fills, and blank boxes."""
    if rect is not None and page_rect is not None and page_rect.get_area() > 0:
        aspect = rect.width / max(rect.height, 1.0)
        if aspect > 7.5 or aspect < 0.14:
            return True
        if (
            rect.y1 < page_rect.height * 0.11 or rect.y0 > page_rect.height * 0.89
        ) and rect.get_area() < 0.04 * page_rect.get_area():
            return True

    arr = np.frombuffer(crop_png, dtype=np.uint8)
    gray = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
    if gray is None:
        return True
    gh, gw = gray.shape
    if min(gw, gh) < 56:
        return True
    aspect_px = gw / max(gh, 1)
    if aspect_px > 8.0 or aspect_px < 0.125:
        return True

    pad = 4 if min(gw, gh) > 24 else 0
    inner = gray[pad : gh - pad, pad : gw - pad]
    _, bw = cv2.threshold(inner, 225, 255, cv2.THRESH_BINARY_INV)
    ink_ratio = float(np.sum(bw > 0)) / float(max(inner.size, 1))
    edges = cv2.Canny(inner, 50, 150)
    edge_count = int(np.sum(edges > 0))
    if edge_count < 32 or ink_ratio < 0.0025:
        return True
    return bool(ink_ratio > 0.82 and float(np.std(inner)) < 28.0)


def _repeated_image_xrefs(doc: pymupdf.Document) -> set[int]:
    """Identify image xrefs repeated across pages as likely headers, footers, or logos."""
    if doc.page_count < 3:
        return set()
    counts: dict[int, int] = {}
    candidate_small_or_margin: set[int] = set()
    for p_idx in range(doc.page_count):
        page = doc[p_idx]
        pr = page.rect
        page_area = max(pr.get_area(), 1.0)
        seen_on_page: set[int] = set()
        for info in page.get_image_info(xrefs=True):
            xref = int(info.get("xref") or 0)
            if xref <= 0 or xref in seen_on_page:
                continue
            seen_on_page.add(xref)
            counts[xref] = counts.get(xref, 0) + 1
            r = pymupdf.Rect(info["bbox"]) & pr
            in_margin = r.y1 < pr.height * 0.16 or r.y0 > pr.height * 0.84
            if in_margin or r.get_area() < 0.12 * page_area:
                candidate_small_or_margin.add(xref)
    threshold = max(2, min(3, doc.page_count // 2 + 1))
    return {x for x, c in counts.items() if x in candidate_small_or_margin and c >= threshold}


def _dedupe_page_candidates(page_cands: list[ExtractedCandidate]) -> list[ExtractedCandidate]:
    """Suppress duplicate hashes and heavily overlapping nested crops on a single page."""
    kept: list[ExtractedCandidate] = []
    seen_hashes: set[str] = set()
    ordered = sorted(
        page_cands,
        key=lambda c: (
            c.detection_confidence,
            ((c.bbox.x1 - c.bbox.x0) * (c.bbox.y1 - c.bbox.y0)) if c.bbox else 0.0,
        ),
        reverse=True,
    )
    for cand in ordered:
        if cand.crop_hash in seen_hashes:
            continue
        if cand.bbox is not None:
            cb = cand.bbox
            c_area = max((cb.x1 - cb.x0) * (cb.y1 - cb.y0), 1e-6)
            overlaps = False
            for prev in kept:
                if prev.bbox is None:
                    continue
                pb = prev.bbox
                ix0, iy0 = max(cb.x0, pb.x0), max(cb.y0, pb.y0)
                ix1, iy1 = min(cb.x1, pb.x1), min(cb.y1, pb.y1)
                if ix1 <= ix0 or iy1 <= iy0:
                    continue
                inter = (ix1 - ix0) * (iy1 - iy0)
                p_area = max((pb.x1 - pb.x0) * (pb.y1 - pb.y0), 1e-6)
                iou = inter / (c_area + p_area - inter)
                if iou > 0.68:
                    overlaps = True
                    break
            if overlaps:
                continue
        seen_hashes.add(cand.crop_hash)
        kept.append(cand)
    kept.sort(key=lambda c: ((c.bbox.y0 if c.bbox else 0.0), (c.bbox.x0 if c.bbox else 0.0)))
    return kept


def _is_mostly_prose_region(page: pymupdf.Page, rect: pymupdf.Rect, crop_png: bytes) -> bool:
    """Reject clipped/ghost PDF image regions that actually cover pure body prose."""
    blocks = page.get_text("blocks", clip=rect)
    words: list[str] = []
    sentence_ends = 0
    for blk in blocks:
        if blk[6] != 0:
            continue
        txt = " ".join(str(blk[4]).split())
        if not txt:
            continue
        words.extend(txt.split())
        sentence_ends += len(_SENTENCE_RE.findall(txt))
    if len(words) < 22 or sentence_ends < 2:
        return False
    # Check whether crop actually contains significant non-text graphic lines or shapes.
    arr = np.frombuffer(crop_png, dtype=np.uint8)
    gray = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
    if gray is None:
        return True
    _, bw = cv2.threshold(gray, 200, 255, cv2.THRESH_BINARY_INV)
    num, _, stats, _ = cv2.connectedComponentsWithStats(bw)
    h, w = gray.shape
    large_graphic_components = 0
    for idx in range(1, num):
        cw, ch, area = int(stats[idx, 2]), int(stats[idx, 3]), int(stats[idx, 4])
        if (cw > w * 0.14 or ch > h * 0.14) and area > 60:
            large_graphic_components += 1
    return large_graphic_components == 0


def _table_rects(page: pymupdf.Page) -> list[pymupdf.Rect]:
    try:
        found = page.find_tables()
        return [pymupdf.Rect(t.bbox) for t in found.tables if getattr(t, "bbox", None)]
    except (RuntimeError, ValueError):
        return []


def _overlaps_table(rect: pymupdf.Rect, tables: list[pymupdf.Rect]) -> bool:
    area = max(rect.get_area(), 1.0)
    return any((rect & t).get_area() / area > 0.55 for t in tables)


def _find_nearby_caption(
    page: pymupdf.Page, rect: pymupdf.Rect
) -> tuple[str | None, pymupdf.Rect | None]:
    """Locate a figure caption line adjacent to `rect`, preferring below and matching X-overlap."""
    search = pymupdf.Rect(
        max(0.0, rect.x0 - 24.0),
        max(0.0, rect.y0 - 24.0),
        min(page.rect.width, rect.x1 + 24.0),
        min(page.rect.height, rect.y1 + 44.0),
    )
    best: tuple[float, str, pymupdf.Rect] | None = None
    raw_dict = page.get_text("dict")
    for block in raw_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        lines = block.get("lines", [])
        block_text = " ".join(
            "".join(str(s.get("text", "")) for s in ln.get("spans", [])) for ln in lines
        ).strip()
        for ln in lines:
            bbox = ln.get("bbox")
            if not bbox or len(bbox) != 4:
                continue
            lr = pymupdf.Rect(bbox)
            if not lr.intersects(search):
                continue
            # Require horizontal overlap with the diagram region so side-by-side captions don't mix.
            x_overlap = min(lr.x1, rect.x1 + 12.0) - max(lr.x0, rect.x0 - 12.0)
            if x_overlap <= 8.0:
                continue
            txt = " ".join(str(s.get("text", "")) for s in ln.get("spans", [])).strip()
            if not txt or len(txt) > 220:
                continue
            if not _CAPTION_RE.match(txt):
                continue
            is_mult = (
                len(lines) <= 3
                and len(block_text) <= 240
                and len(re.findall(r"\bfig", block_text, re.I)) <= 1
            )
            full_txt = " ".join(block_text.split()) if is_mult else " ".join(txt.split())
            full_rect = pymupdf.Rect(block["bbox"]) if is_mult else lr
            is_below = lr.y0 >= rect.y1 - 10.0
            dist = abs(lr.y0 - rect.y1) if is_below else (abs(rect.y0 - lr.y1) + 35.0)
            if best is None or dist < best[0]:
                best = (dist, full_txt, full_rect)
    if best is not None:
        return best[1], best[2]
    return None, None


def _extract_native_spans(page: pymupdf.Page, clip: pymupdf.Rect) -> list[DiagramOcrToken]:
    """Extract PDF native words inside `clip` normalized to 0..100 crop space."""
    spans_out: list[DiagramOcrToken] = []
    cw = max(clip.width, 1.0)
    ch = max(clip.height, 1.0)
    for x0_pt, y0_pt, x1_pt, y1_pt, word, _blk, line_no, _w in page.get_text(
        "words", clip=clip, sort=True
    ):
        txt = " ".join(str(word).split()).strip()
        if not txt:
            continue
        x0 = max(0.0, min(100.0, ((float(x0_pt) - clip.x0) / cw) * 100.0))
        y0 = max(0.0, min(100.0, ((float(y0_pt) - clip.y0) / ch) * 100.0))
        x1 = max(x0, min(100.0, ((float(x1_pt) - clip.x0) / cw) * 100.0))
        y1 = max(y0, min(100.0, ((float(y1_pt) - clip.y0) / ch) * 100.0))
        spans_out.append(
            DiagramOcrToken(
                text=txt,
                x0=round(x0, 2),
                y0=round(y0, 2),
                x1=round(x1, 2),
                y1=round(y1, 2),
                confidence=1.0,
                line_index=int(line_no) + 1,
                source="pdf-text",
            )
        )
    return spans_out


def _include_adjacent_diagram_labels(page: pymupdf.Page, cluster: pymupdf.Rect) -> pymupdf.Rect:
    """Expand a vector/image cluster to absorb short nearby component labels (e.g. '6 V', 'R1')."""
    expanded = pymupdf.Rect(cluster)
    zone = pymupdf.Rect(
        max(0.0, cluster.x0 - 58.0),
        max(0.0, cluster.y0 - 28.0),
        min(page.rect.width, cluster.x1 + 58.0),
        min(page.rect.height, cluster.y1 + 22.0),
    )
    for block in page.get_text("dict").get("blocks", []):
        if block.get("type") != 0:
            continue
        for ln in block.get("lines", []):
            bbox = ln.get("bbox")
            if not bbox or len(bbox) != 4:
                continue
            lr = pymupdf.Rect(bbox) & page.rect
            if not lr.intersects(zone):
                continue
            txt = " ".join(str(s.get("text", "")) for s in ln.get("spans", [])).strip()
            if not txt or len(txt) > 26 or _CAPTION_RE.match(txt):
                continue
            words = txt.split()
            if len(words) > 4 or (txt.endswith(".") and len(words) >= 3):
                continue
            dx = max(0.0, cluster.x0 - lr.x1, lr.x0 - cluster.x1)
            dy = max(0.0, cluster.y0 - lr.y1, lr.y0 - cluster.y1)
            if dx <= 54.0 and dy <= 22.0:
                expanded |= lr
    return expanded


def _clamp_padding_against_outside_text(
    page: pymupdf.Page, cluster: pymupdf.Rect, pad_rect: pymupdf.Rect
) -> pymupdf.Rect:
    """Keep `pad_rect` from bleeding into outside prose/captions while preserving figure labels."""
    top_limit = pad_rect.y0
    bot_limit = pad_rect.y1
    for blk in page.get_text("blocks"):
        if blk[6] != 0:
            continue
        br = pymupdf.Rect(blk[:4])
        # Ignore text already inside the graphical cluster.
        if br.intersects(cluster):
            continue
        # Must overlap horizontally with pad_rect to collide vertically.
        if min(br.x1, pad_rect.x1) - max(br.x0, pad_rect.x0) <= 6.0:
            continue
        if br.y1 <= cluster.y0 and br.y1 > top_limit:
            top_limit = max(top_limit, br.y1 + 1.5)
        elif br.y0 >= cluster.y1 and br.y0 < bot_limit:
            bot_limit = min(bot_limit, br.y0 - 1.5)
    if top_limit >= bot_limit - 10.0:
        return pad_rect
    return pymupdf.Rect(pad_rect.x0, top_limit, pad_rect.x1, bot_limit)


def _extract_vector_primitives(page: pymupdf.Page, clip: pymupdf.Rect) -> VectorPrimitiveSummary:
    cw = max(clip.width, 1.0)
    ch = max(clip.height, 1.0)

    def nx(x: float) -> float:
        return round(max(0.0, min(100.0, ((x - clip.x0) / cw) * 100.0)), 2)

    def ny(y: float) -> float:
        return round(max(0.0, min(100.0, ((y - clip.y0) / ch) * 100.0)), 2)

    lines: list[VectorLine] = []
    shapes: list[VectorShape] = []
    for drawing in page.get_drawings():
        dr = pymupdf.Rect(drawing["rect"])
        if not dr.intersects(clip):
            continue
        # Skip large background tint fills.
        if drawing.get("type") == "f" and dr.get_area() > 0.45 * clip.get_area():
            continue
        items = drawing.get("items", [])
        for item in items:
            op = item[0]
            if op == "l" and len(item) >= 3:
                p1, p2 = item[1], item[2]
                lines.append(VectorLine(x0=nx(p1.x), y0=ny(p1.y), x1=nx(p2.x), y1=ny(p2.y)))
            elif op == "c" and len(item) >= 5:
                p1, p4 = item[1], item[4]
                lines.append(
                    VectorLine(x0=nx(p1.x), y0=ny(p1.y), x1=nx(p4.x), y1=ny(p4.y), is_curve=True)
                )
            elif op == "re" and len(item) >= 2:
                rr = pymupdf.Rect(item[1])
                if rr.width >= 3 and rr.height >= 3 and rr.get_area() < 0.85 * clip.get_area():
                    shapes.append(
                        VectorShape(
                            kind="rect",
                            x0=nx(rr.x0),
                            y0=ny(rr.y0),
                            x1=nx(rr.x1),
                            y1=ny(rr.y1),
                        )
                    )
        # Small filled triangles often mark arrowheads.
        if (
            drawing.get("type") in {"f", "fs"}
            and 3 <= dr.width <= 18
            and 3 <= dr.height <= 18
            and 2 <= len(items) <= 4
            and any(it[0] == "l" for it in items)
        ):
            shapes.append(
                VectorShape(
                    kind="arrow",
                    x0=nx(dr.x0),
                    y0=ny(dr.y0),
                    x1=nx(dr.x1),
                    y1=ny(dr.y1),
                )
            )
    return VectorPrimitiveSummary(lines=lines[:800], shapes=shapes[:250])


def _detect_scanned_diagram_regions(page_png: bytes) -> list[tuple[pymupdf.Rect, float]]:
    """Use OpenCV to find non-text diagram regions on a scanned image page (pixel -> 72dpi pt)."""
    arr = np.frombuffer(page_png, dtype=np.uint8)
    gray = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
    if gray is None:
        return []
    h, w = gray.shape
    _, bw = cv2.threshold(gray, 210, 255, cv2.THRESH_BINARY_INV)
    # Remove tiny noise speckles.
    bw = cv2.morphologyEx(bw, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))

    # Identify connected components that are significantly taller/wider than body text lines.
    num, _, stats, _ = cv2.connectedComponentsWithStats(bw)
    mask = np.zeros_like(bw)
    graphic_count = 0
    for idx in range(1, num):
        x, y, cw, ch, area = (int(stats[idx, k]) for k in range(5))
        if area < 35:
            continue
        # Tall symbols/boxes/loops OR wide thin graphic lines (skip blurred single prose lines).
        is_tall_graphic = ch > max(26, int(h * 0.025))
        is_wide_wire = ch <= 12 and cw > max(90, int(w * 0.12))
        if is_tall_graphic or is_wide_wire:
            # Reject single thin full-width page border/divider line or tiny header word.
            if (cw > w * 0.88 and ch <= 6) or (ch > h * 0.88 and cw <= 6):
                continue
            if y < h * 0.10 and cw < w * 0.25 and ch < h * 0.12:
                continue
            mask[y : y + ch, x : x + cw] = 255
            graphic_count += 1

    if graphic_count == 0:
        return []

    # Dilate graphical primitives into diagram blocks.
    k_w = max(15, int(w * 0.035))
    k_h = max(15, int(h * 0.035))
    dilated = cv2.dilate(mask, np.ones((k_h, k_w), np.uint8), iterations=2)
    contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    regions: list[tuple[pymupdf.Rect, float]] = []
    for cnt in contours:
        x, y, cw, ch = cv2.boundingRect(cnt)
        if cw < w * 0.10 or ch < h * 0.08:
            continue
        sub = bw[y : y + ch, x : x + cw]
        # Verify edge/line density isn't just a giant dense paragraph block.
        edges = cv2.Canny(gray[y : y + ch, x : x + cw], 50, 150)
        lines = cv2.HoughLinesP(
            edges,
            rho=1,
            theta=np.pi / 180,
            threshold=35,
            minLineLength=max(24, int(min(cw, ch) * 0.12)),
            maxLineGap=8,
        )
        # Check horizontal text-line periodicity vs diagram line/contour structure.
        row_sums = np.sum(sub > 0, axis=1)
        active_rows = np.sum(row_sums > cw * 0.04)
        fill_ratio = float(np.sum(sub > 0)) / float(max(cw * ch, 1))
        has_lines = lines is not None and len(lines) >= 2
        if not has_lines and fill_ratio < 0.02:
            continue
        if not has_lines and active_rows > ch * 0.72 and fill_ratio > 0.18:
            # Uniform dense text block without structural lines/shapes -> skip.
            continue
        conf = 0.78 if has_lines else 0.58
        regions.append((pymupdf.Rect(float(x), float(y), float(x + cw), float(y + ch)), conf))
    return regions


def _cluster_boxes(boxes: list[pymupdf.Rect], pad: float = 12.0) -> list[pymupdf.Rect]:
    clusters: list[pymupdf.Rect] = []
    for box in boxes:
        exp = pymupdf.Rect(box.x0 - pad, box.y0 - pad, box.x1 + pad, box.y1 + pad)
        merged_indices = [i for i, c in enumerate(clusters) if c.intersects(exp)]
        if not merged_indices:
            clusters.append(pymupdf.Rect(box))
        else:
            nb = pymupdf.Rect(box)
            for idx in reversed(merged_indices):
                nb |= clusters.pop(idx)
            clusters.append(nb)
    changed = True
    while changed:
        changed = False
        out: list[pymupdf.Rect] = []
        for c in clusters:
            exp = pymupdf.Rect(c.x0 - pad / 2, c.y0 - pad / 2, c.x1 + pad / 2, c.y1 + pad / 2)
            for idx, existing in enumerate(out):
                if existing.intersects(exp):
                    out[idx] = existing | c
                    changed = True
                    break
            else:
                out.append(c)
        clusters = out
    return clusters


def extract_pdf_diagram_candidates(
    pdf_bytes: bytes,
    doc_sha256: str,
    *,
    page_numbers: list[int] | None = None,
    dpi: int = 220,
    max_dim: int = 1280,
) -> list[ExtractedCandidate]:
    """Extract diagram candidates from selected (or all) PDF pages without dropping labels."""
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    candidates: list[ExtractedCandidate] = []
    try:
        repeated_xrefs = _repeated_image_xrefs(doc)
        targets = (
            [p for p in page_numbers if 1 <= p <= doc.page_count]
            if page_numbers is not None
            else list(range(1, doc.page_count + 1))
        )
        for page_num in targets:
            page = doc[page_num - 1]
            pr = page.rect
            if pr.width <= 0 or pr.height <= 0:
                continue

            selectable_chars = len("".join(page.get_text().split()))
            tables = _table_rects(page)
            image_infos = [
                info
                for info in page.get_image_info(xrefs=True)
                if int(info.get("xref") or 0) not in repeated_xrefs
            ]
            drawings = page.get_drawings()
            has_large_fullpage_raster = len(drawings) < 4 and any(
                (pymupdf.Rect(info["bbox"]) & pr).get_area() >= 0.55 * max(pr.get_area(), 1.0)
                for info in image_infos
            )
            page_candidates: list[ExtractedCandidate] = []

            # Scanned / OCR full-scan page path: segment non-text regions via OpenCV.
            if (selectable_chars < 40 and (image_infos or drawings)) or has_large_fullpage_raster:
                scan_dpi = 150
                pix = page.get_pixmap(dpi=scan_dpi, colorspace=pymupdf.csRGB, alpha=False)
                scale_to_pt = 72.0 / scan_dpi
                scan_regions = _detect_scanned_diagram_regions(bytes(pix.tobytes("png")))
                for idx, (px_rect, conf) in enumerate(scan_regions, start=1):
                    pt_rect = (
                        pymupdf.Rect(
                            px_rect.x0 * scale_to_pt,
                            px_rect.y0 * scale_to_pt,
                            px_rect.x1 * scale_to_pt,
                            px_rect.y1 * scale_to_pt,
                        )
                        & pr
                    )
                    if pt_rect.width < 52 or pt_rect.height < 46:
                        continue
                    if _overlaps_table(pt_rect, tables):
                        continue
                    pad_rect = pymupdf.Rect(
                        max(0.0, pt_rect.x0 - 14.0),
                        max(0.0, pt_rect.y0 - 14.0),
                        min(pr.width, pt_rect.x1 + 14.0),
                        min(pr.height, pt_rect.y1 + 14.0),
                    )
                    crop_pix = page.get_pixmap(
                        dpi=dpi, clip=pad_rect, colorspace=pymupdf.csRGB, alpha=False
                    )
                    crop_png, crop_hash = _normalize_crop_png(
                        bytes(crop_pix.tobytes("png")), max_dim=max_dim
                    )
                    if _is_clutter_or_empty_crop(
                        crop_png, rect=pad_rect, page_rect=pr
                    ) or _is_mostly_prose_region(page, pad_rect, crop_png):
                        continue
                    caption, _ = _find_nearby_caption(page, pad_rect)
                    domain = _classify_text_cues(caption or "", has_vectors=False)
                    page_candidates.append(
                        ExtractedCandidate(
                            diagram_id=f"p{page_num}-d{idx}",
                            doc_sha256=doc_sha256,
                            page=page_num,
                            source_type="pdf",
                            section_label=None,
                            caption=caption,
                            bbox=DiagramBox(
                                x0=round(pad_rect.x0 / pr.width, 4),
                                y0=round(pad_rect.y0 / pr.height, 4),
                                x1=round(pad_rect.x1 / pr.width, 4),
                                y1=round(pad_rect.y1 / pr.height, 4),
                            ),
                            crop_png=crop_png,
                            crop_hash=crop_hash,
                            detection_method="opencv-scanned-region",
                            detection_confidence=round(conf, 3),
                            initial_domain=domain,
                            needs_review=conf < 0.65,
                            vector_summary=None,
                            native_text_spans=[],
                        )
                    )
                for clean_idx, cand in enumerate(_dedupe_page_candidates(page_candidates), start=1):
                    candidates.append(replace(cand, diagram_id=f"p{page_num}-d{clean_idx}"))
                continue

            # Digital / hybrid PDF page path: cluster embedded images + vector drawings.
            raw_boxes: list[pymupdf.Rect] = []
            vector_box_count = 0
            image_box_count = 0

            for d in drawings:
                r = pymupdf.Rect(d["rect"]) & pr
                # Expand 1D vector lines/stems so thin connectors bridge connected blocks.
                if r.width < 1.0 and r.height >= 6.0:
                    r = pymupdf.Rect(r.x0 - 1.0, r.y0, r.x1 + 1.0, r.y1) & pr
                elif r.height < 1.0 and r.width >= 6.0:
                    r = pymupdf.Rect(r.x0, r.y0 - 1.0, r.x1, r.y1 + 1.0) & pr
                if r.is_empty or r.width < 1 or r.height < 1:
                    continue
                if r.height < 4 and r.width > pr.width * 0.5:
                    continue
                if r.y1 < pr.height * 0.08 or r.y0 > pr.height * 0.94:
                    continue
                # Skip large light-shaded background boxes or outer prose container borders.
                if d.get("type") == "f" and (
                    r.width > pr.width * 0.35 or r.height > pr.height * 0.25
                ):
                    continue
                if r.get_area() > 0.18 * pr.get_area():
                    inner_words = len(" ".join(page.get_text(clip=r).split()).split())
                    if inner_words > 20:
                        continue
                raw_boxes.append(r)
                vector_box_count += 1

            for info in image_infos:
                r = pymupdf.Rect(info["bbox"]) & pr
                if r.is_empty or r.width < 4 or r.height < 4:
                    continue
                if r.get_area() > 0.9 * pr.get_area():
                    continue
                raw_boxes.append(r)
                image_box_count += 1

            clusters = _cluster_boxes(raw_boxes, pad=12.0)
            # Sort top-to-bottom, left-to-right for deterministic diagram IDs.
            clusters.sort(key=lambda r: (round(r.y0 / 40.0), r.x0))

            fig_idx = 0
            for cluster in clusters:
                if cluster.width < 45 or cluster.height < 40:
                    continue
                if _overlaps_table(cluster, tables):
                    continue

                caption, _cap_rect = _find_nearby_caption(page, cluster)
                cluster_with_labels = _include_adjacent_diagram_labels(page, cluster)
                pad_rect = pymupdf.Rect(
                    max(0.0, cluster_with_labels.x0 - 12.0),
                    max(0.0, cluster_with_labels.y0 - 12.0),
                    min(pr.width, cluster_with_labels.x1 + 12.0),
                    min(pr.height, cluster_with_labels.y1 + 12.0),
                )
                pad_rect = _clamp_padding_against_outside_text(page, cluster_with_labels, pad_rect)

                crop_pix = page.get_pixmap(
                    dpi=dpi, clip=pad_rect, colorspace=pymupdf.csRGB, alpha=False
                )
                crop_png, crop_hash = _normalize_crop_png(
                    bytes(crop_pix.tobytes("png")), max_dim=max_dim
                )
                if _is_clutter_or_empty_crop(
                    crop_png, rect=pad_rect, page_rect=pr
                ) or _is_mostly_prose_region(page, pad_rect, crop_png):
                    continue

                vec = _extract_vector_primitives(page, pad_rect)
                spans = _extract_native_spans(page, pad_rect)

                # Reject empty/flat single-color decorative boxes with no lines, curves, or images.
                has_img = any(
                    (pymupdf.Rect(i["bbox"]) & pad_rect).get_area() > 400 for i in image_infos
                )
                if not has_img and len(vec.lines) < 3 and len(vec.shapes) < 2:
                    continue

                fig_idx += 1
                method = (
                    "pymupdf-hybrid-cluster"
                    if (vector_box_count and image_box_count)
                    else ("pymupdf-vector-cluster" if len(vec.lines) >= 3 else "pymupdf-image")
                )
                conf = 0.90 if (caption or len(vec.lines) >= 5 or has_img) else 0.72
                cue_text = " ".join([caption or "", *(s.text for s in spans[:30])])
                domain = _classify_text_cues(cue_text, has_vectors=len(vec.lines) >= 3)
                page_candidates.append(
                    ExtractedCandidate(
                        diagram_id=f"p{page_num}-d{fig_idx}",
                        doc_sha256=doc_sha256,
                        page=page_num,
                        source_type="pdf",
                        section_label=None,
                        caption=caption,
                        bbox=DiagramBox(
                            x0=round(pad_rect.x0 / pr.width, 4),
                            y0=round(pad_rect.y0 / pr.height, 4),
                            x1=round(pad_rect.x1 / pr.width, 4),
                            y1=round(pad_rect.y1 / pr.height, 4),
                        ),
                        crop_png=crop_png,
                        crop_hash=crop_hash,
                        detection_method=method,
                        detection_confidence=round(conf, 3),
                        initial_domain=domain,
                        needs_review=conf < 0.65,
                        vector_summary=vec if (vec.lines or vec.shapes) else None,
                        native_text_spans=spans,
                    )
                )
            for clean_idx, cand in enumerate(_dedupe_page_candidates(page_candidates), start=1):
                candidates.append(replace(cand, diagram_id=f"p{page_num}-d{clean_idx}"))
    finally:
        doc.close()
    return candidates


def _resolve_docx_rels(archive: zipfile.ZipFile) -> dict[str, str]:
    rels: dict[str, str] = {}
    if "word/_rels/document.xml.rels" not in archive.namelist():
        return rels
    info = archive.getinfo("word/_rels/document.xml.rels")
    if info.file_size > _MAX_DOCX_XML:
        return rels
    root = ElementTree.fromstring(archive.read(info))  # noqa: S314
    for rel in root.iter(f"{_REL_NS}Relationship"):
        rid = rel.attrib.get("Id")
        target = rel.attrib.get("Target")
        if rid and target:
            clean_target = target.lstrip("/")
            if not clean_target.startswith("word/"):
                clean_target = f"word/{clean_target}"
            rels[rid] = clean_target
    return rels


def _is_docx_heading(p_elem: ElementTree.Element, text: str) -> bool:
    p_pr = p_elem.find(f"{_W_NS}pPr")
    if p_pr is not None:
        style = p_pr.find(f"{_W_NS}pStyle")
        if style is not None:
            val = style.attrib.get(f"{_W_NS}val", "")
            if "heading" in val.lower() or val.lower().startswith("title"):
                return True
    if len(text) <= 90 and re.match(r"^(?:\d+(?:\.\d+)*|section|chapter|unit)\b", text, re.I):
        return not text.endswith(".")
    return False


def _extract_rel_ids(elem: ElementTree.Element) -> list[str]:
    rids: list[str] = []
    for blip in elem.iter(f"{_A_NS}blip"):
        rid = blip.attrib.get(f"{_R_NS}embed") or blip.attrib.get(f"{_R_NS}link")
        if rid and rid not in rids:
            rids.append(rid)
    for img in elem.iter(f"{{{_V_NS}}}imagedata"):
        rid = img.attrib.get(f"{_R_NS}id")
        if rid and rid not in rids:
            rids.append(rid)
    return rids


def extract_docx_structure(
    docx_bytes: bytes,
    doc_sha256: str,
    *,
    max_dim: int = 1280,
) -> list[DocxSection]:
    """Extract ordered DOCX sections, paragraphs, tables, and embedded diagrams."""
    with zipfile.ZipFile(io.BytesIO(docx_bytes)) as archive:
        info = archive.getinfo("word/document.xml")
        if info.file_size > _MAX_DOCX_XML:
            raise ValueError("DOCX document.xml exceeds size limit.")
        root = ElementTree.fromstring(archive.read(info))  # noqa: S314
        rels = _resolve_docx_rels(archive)
        body = root.find(f"{_W_NS}body")
        if body is None:
            return []

        sections: list[DocxSection] = []
        current_label = "Document"
        current_paragraphs: list[str] = []
        current_tables: list[list[list[str]]] = []
        current_candidates: list[ExtractedCandidate] = []
        section_num = 1
        fig_counter = 0

        def flush_section() -> None:
            nonlocal section_num, current_paragraphs, current_tables, current_candidates
            if current_paragraphs or current_tables or current_candidates:
                sections.append(
                    DocxSection(
                        section_index=section_num,
                        section_label=current_label,
                        paragraphs=list(current_paragraphs),
                        tables=list(current_tables),
                        candidates=list(current_candidates),
                    )
                )
                section_num += 1
                current_paragraphs = []
                current_tables = []
                current_candidates = []

        def process_rids(rids: list[str], nearby_text: str | None) -> None:
            nonlocal fig_counter
            for rid in rids:
                target = rels.get(rid)
                if not target or target not in archive.namelist():
                    continue
                media_info = archive.getinfo(target)
                if media_info.file_size > _MAX_MEDIA_BYTES or media_info.file_size == 0:
                    continue
                raw_img = archive.read(media_info)
                try:
                    crop_png, crop_hash = _normalize_crop_png(raw_img, max_dim=max_dim)
                except (RuntimeError, ValueError, pymupdf.FileDataError):
                    continue
                arr = np.frombuffer(crop_png, dtype=np.uint8)
                decoded = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                if decoded is None:
                    continue
                h, w = decoded.shape[:2]
                if w < 64 or h < 64 or _is_clutter_or_empty_crop(crop_png):
                    continue
                fig_counter += 1
                caption = nearby_text if nearby_text and _CAPTION_RE.match(nearby_text) else None
                cue = " ".join(filter(None, [current_label, caption or "", nearby_text or ""]))
                domain = _classify_text_cues(cue, has_vectors=False)
                current_candidates.append(
                    ExtractedCandidate(
                        diagram_id=f"docx-s{section_num}-d{fig_counter}",
                        doc_sha256=doc_sha256,
                        page=section_num,
                        source_type="docx",
                        section_label=current_label,
                        caption=caption,
                        bbox=None,
                        crop_png=crop_png,
                        crop_hash=crop_hash,
                        detection_method=f"docx-relationship:{Path(target).name}",
                        detection_confidence=0.92 if caption else 0.78,
                        initial_domain=domain,
                        needs_review=False,
                        vector_summary=None,
                        native_text_spans=[],
                    )
                )

        body_children = list(body)
        for idx, elem in enumerate(body_children):
            if elem.tag == f"{_W_NS}p":
                p_text = "".join(t.text or "" for t in elem.iter(f"{_W_NS}t")).strip()
                if p_text and _is_docx_heading(elem, p_text):
                    if current_paragraphs or current_tables or current_candidates:
                        flush_section()
                    current_label = p_text[:120]
                    current_paragraphs.append(p_text)
                elif p_text:
                    current_paragraphs.append(p_text)

                rids = _extract_rel_ids(elem)
                if rids:
                    next_text = None
                    if idx + 1 < len(body_children) and body_children[idx + 1].tag == f"{_W_NS}p":
                        next_text = "".join(
                            t.text or "" for t in body_children[idx + 1].iter(f"{_W_NS}t")
                        ).strip()
                    nearby = next_text if next_text and _CAPTION_RE.match(next_text) else p_text
                    process_rids(rids, nearby or None)
            elif elem.tag == f"{_W_NS}tbl":
                rows_data: list[list[str]] = []
                for tr in elem.findall(f"{_W_NS}tr"):
                    row_cells: list[str] = []
                    for tc in tr.findall(f"{_W_NS}tc"):
                        cell_txt = " ".join(
                            "".join(t.text or "" for t in p.iter(f"{_W_NS}t")).strip()
                            for p in tc.findall(f"{_W_NS}p")
                        ).strip()
                        row_cells.append(cell_txt)
                        cell_rids = _extract_rel_ids(tc)
                        if cell_rids:
                            process_rids(cell_rids, cell_txt or None)
                    if any(row_cells):
                        rows_data.append(row_cells)
                if rows_data:
                    current_tables.append(rows_data)

        flush_section()
        return sections


def extract_image_diagram_candidates(
    image_bytes: bytes,
    doc_sha256: str,
    *,
    title: str = "",
    max_dim: int = 1280,
) -> list[ExtractedCandidate]:
    """Detect diagram candidate(s) from a directly uploaded PNG/JPEG photo."""
    crop_png, _crop_hash = _normalize_crop_png(image_bytes, max_dim=max_dim)
    regions = _detect_scanned_diagram_regions(crop_png)
    if not regions:
        return []
    arr = np.frombuffer(crop_png, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        return []
    ih, iw = img.shape[:2]
    candidates: list[ExtractedCandidate] = []
    for idx, (rect, conf) in enumerate(regions, start=1):
        x0 = max(0, int(rect.x0) - 16)
        y0 = max(0, int(rect.y0) - 16)
        x1 = min(iw, int(rect.x1) + 16)
        y1 = min(ih, int(rect.y1) + 16)
        sub = img[y0:y1, x0:x1]
        ok, enc = cv2.imencode(".png", sub)
        if not ok:
            continue
        sub_png, sub_hash = _normalize_crop_png(enc.tobytes(), max_dim=max_dim)
        candidates.append(
            ExtractedCandidate(
                diagram_id=f"img-d{idx}",
                doc_sha256=doc_sha256,
                page=1,
                source_type="image",
                section_label=title or None,
                caption=None,
                bbox=DiagramBox(
                    x0=round(x0 / iw, 4),
                    y0=round(y0 / ih, 4),
                    x1=round(x1 / iw, 4),
                    y1=round(y1 / ih, 4),
                ),
                crop_png=sub_png,
                crop_hash=sub_hash,
                detection_method="opencv-image-region",
                detection_confidence=round(conf, 3),
                initial_domain=_classify_text_cues(title, has_vectors=False),
                needs_review=conf < 0.65,
            )
        )
    return candidates
