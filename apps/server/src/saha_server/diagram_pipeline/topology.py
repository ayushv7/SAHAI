"""Stage E: Geometric & vector relationship verification and structured diagram assembly."""

from __future__ import annotations

import math
import re
import unicodedata
from collections import deque
from dataclasses import dataclass

import cv2
import numpy as np

from saha_server.diagram_pipeline.extractor import ExtractedCandidate, VectorPrimitiveSummary
from saha_server.diagram_pipeline.vision import VisionAnalysisOutcome, VisionComponent
from saha_server.schemas import (
    Diagram,
    DiagramAnalysisStatus,
    DiagramBox,
    DiagramDomain,
    DiagramEdge,
    DiagramExplanation,
    DiagramNode,
    DiagramNodeKind,
    DiagramOcrResult,
    DiagramOcrToken,
    EvidenceBasis,
    RelationshipVerificationStatus,
)

_KIND_MAP: dict[str, DiagramNodeKind] = {
    "battery": "battery",
    "voltage source": "battery",
    "power supply": "battery",
    "dc supply": "battery",
    "cell": "cell",
    "resistor": "resistor",
    "resistance": "resistor",
    "ammeter": "ammeter",
    "voltmeter": "voltmeter",
    "wire": "wire",
    "conductor": "wire",
    "junction": "junction",
    "node": "node",
    "switch": "switch",
    "key": "switch",
    "bulb": "bulb",
    "lamp": "bulb",
    "lens": "lens",
    "mirror": "mirror",
    "ray": "ray",
    "axis": "axis",
    "point": "point",
    "process": "process",
    "step": "process",
    "decision": "decision",
    "condition": "decision",
    "start": "start_end",
    "end": "start_end",
    "start_end": "start_end",
    "terminal": "start_end",
    "block": "block",
    "module": "block",
    "subsystem": "block",
    "arrow": "arrow",
    "organ": "organ",
    "structure": "structure",
    "legend": "legend",
    "label": "label",
    "unknown": "unknown",
}

_DOMAIN_MAP: dict[str, DiagramDomain] = {
    "circuit": "circuit",
    "electrical circuit": "circuit",
    "series circuit": "circuit",
    "parallel circuit": "circuit",
    "optics": "optics",
    "ray optics": "optics",
    "graph": "graph",
    "chart": "chart",
    "bar chart": "chart",
    "line chart": "chart",
    "pie chart": "chart",
    "flowchart": "flowchart",
    "flow chart": "flowchart",
    "block": "block",
    "block diagram": "block",
    "process": "process",
    "process diagram": "process",
    "network": "network",
    "network diagram": "network",
    "biological": "biological",
    "anatomical": "biological",
    "biology": "biological",
    "technical": "technical",
    "technical illustration": "technical",
}


@dataclass(frozen=True)
class GeometricFeatures:
    """Extracted OpenCV + PDF vector geometry in normalized 0..100 crop coordinates."""

    junctions: list[tuple[float, float]]
    crossings: list[tuple[float, float]]
    arrowheads: list[tuple[float, float]]
    shape_boxes: list[tuple[float, float, float, float, str]]  # x0, y0, x1, y1, kind
    wire_mask: np.ndarray | None  # 100x100 normalized binary connectivity grid
    line_segments: list[tuple[float, float, float, float]]


_SORTED_KIND_KEYS = sorted(_KIND_MAP.keys(), key=len, reverse=True)


_GENERIC_KINDS: set[DiagramNodeKind] = {
    "other",
    "unknown",
    "block",
    "node",
    "label",
    "structure",
    "point",
}


def _norm_kind(raw: str, fallback_text: str = "") -> DiagramNodeKind:
    cleaned = " ".join(raw.lower().replace("_", " ").split())
    direct: DiagramNodeKind | None = _KIND_MAP.get(cleaned)
    if direct is None:
        for key in _SORTED_KIND_KEYS:
            if key in cleaned:
                direct = _KIND_MAP[key]
                break
    if direct is not None and direct not in _GENERIC_KINDS:
        return direct
    if fallback_text:
        fallback_clean = " ".join(fallback_text.lower().replace("_", " ").split())
        for key in _SORTED_KIND_KEYS:
            resolved = _KIND_MAP[key]
            if resolved in _GENERIC_KINDS:
                continue
            if re.search(rf"\b{re.escape(key)}\b", fallback_clean):
                return resolved
    return direct if direct is not None else "other"


def _norm_domain(raw: str, fallback: DiagramDomain) -> DiagramDomain:
    cleaned = " ".join(raw.lower().replace("_", " ").split())
    if cleaned in _DOMAIN_MAP:
        return _DOMAIN_MAP[cleaned]
    for key, dom in _DOMAIN_MAP.items():
        if key in cleaned:
            return dom
    return fallback


def _slug(text: str, idx: int) -> str:
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    base = re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-")
    return f"{base[:24]}-{idx}" if base else f"node-{idx}"


def _norm_tokens(text: str) -> set[str]:
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    return set(re.findall(r"[a-z0-9]+", ascii_text.lower()))


def _extract_geometry(
    crop_png: bytes,
    ocr_tokens: list[DiagramOcrToken],
    vector_summary: VectorPrimitiveSummary | None,
) -> GeometricFeatures:
    """Detect junctions, unmarked crossings, arrowheads, shapes, and a connectivity grid."""
    arr = np.frombuffer(crop_png, dtype=np.uint8)
    gray = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
    if gray is None:
        return GeometricFeatures([], [], [], [], None, [])

    h, w = gray.shape[:2]
    _, bw = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)

    # Mask out OCR text token boxes before tracing structural lines/wires.
    wire_bw = bw.copy()
    for tok in ocr_tokens:
        if len(tok.text.strip()) == 0:
            continue
        x0 = max(0, int((tok.x0 / 100.0) * w) - 2)
        y0 = max(0, int((tok.y0 / 100.0) * h) - 2)
        x1 = min(w, int((tok.x1 / 100.0) * w) + 2)
        y1 = min(h, int((tok.y1 / 100.0) * h) + 2)
        if (x1 - x0) < w * 0.45 and (y1 - y0) < h * 0.45:
            wire_bw[y0:y1, x0:x1] = 0

    # Detect shapes (rectangles/circles/triangles) via contours.
    contours, _ = cv2.findContours(bw, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
    shape_boxes: list[tuple[float, float, float, float, str]] = []
    junctions: list[tuple[float, float]] = []
    arrowheads: list[tuple[float, float]] = []

    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area < 12:
            continue
        bx, by, bw_c, bh_c = cv2.boundingRect(cnt)
        nx0 = round((bx / max(w, 1)) * 100.0, 2)
        ny0 = round((by / max(h, 1)) * 100.0, 2)
        nx1 = round(((bx + bw_c) / max(w, 1)) * 100.0, 2)
        ny1 = round(((by + bh_c) / max(h, 1)) * 100.0, 2)
        cx = (nx0 + nx1) / 2.0
        cy = (ny0 + ny1) / 2.0

        peri = cv2.arcLength(cnt, True)
        if peri <= 0:
            continue
        approx = cv2.approxPolyDP(cnt, 0.04 * peri, True)
        circularity = (4.0 * math.pi * area) / (peri * peri)
        fill_ratio = area / max(float(bw_c * bh_c), 1.0)

        # Small solid filled circular blob: likely wire junction dot.
        if (
            4 <= bw_c <= max(18, int(w * 0.045))
            and 4 <= bh_c <= max(18, int(h * 0.045))
            and circularity > 0.65
            and fill_ratio > 0.55
        ):
            junctions.append((round(cx, 2), round(cy, 2)))
            continue

        # Small filled triangle: likely arrowhead.
        if (
            len(approx) == 3
            and 4 <= bw_c <= max(24, int(w * 0.06))
            and 4 <= bh_c <= max(24, int(h * 0.06))
            and fill_ratio > 0.38
        ):
            arrowheads.append((round(cx, 2), round(cy, 2)))
            continue

        if bw_c >= w * 0.06 and bh_c >= h * 0.05 and (bw_c < w * 0.92 or bh_c < h * 0.92):
            if len(approx) == 4:
                # Distinguish diamond vs upright rectangle.
                pts = approx.reshape(-1, 2)
                xs = sorted(pts[:, 0])
                ys = sorted(pts[:, 1])
                is_diamond = (
                    abs((xs[1] + xs[2]) / 2 - (bx + bw_c / 2)) < bw_c * 0.15
                    and abs((ys[1] + ys[2]) / 2 - (by + bh_c / 2)) < bh_c * 0.15
                    and fill_ratio < 0.68
                )
                shape_boxes.append((nx0, ny0, nx1, ny1, "decision" if is_diamond else "block"))
            elif circularity > 0.72:
                shape_boxes.append((nx0, ny0, nx1, ny1, "circle"))

    # Add PDF vector arrowheads & boxes if available.
    line_segments: list[tuple[float, float, float, float]] = []
    if vector_summary is not None:
        for shp in vector_summary.shapes:
            if shp.kind == "arrow":
                arrowheads.append(
                    (round((shp.x0 + shp.x1) / 2, 2), round((shp.y0 + shp.y1) / 2, 2))
                )
            elif shp.kind == "rect":
                shape_boxes.append((shp.x0, shp.y0, shp.x1, shp.y1, "block"))
        for ln in vector_summary.lines:
            line_segments.append((ln.x0, ln.y0, ln.x1, ln.y1))

    # Hough line detection on wire mask to detect crossing lines without junction dots.
    edges = cv2.Canny(wire_bw, 50, 150)
    hough = cv2.HoughLinesP(
        edges,
        rho=1,
        theta=np.pi / 180,
        threshold=24,
        minLineLength=max(16, int(min(w, h) * 0.07)),
        maxLineGap=6,
    )
    if hough is not None:
        for item in hough[:180]:
            coords = np.asarray(item).reshape(-1)
            if coords.size < 4:
                continue
            x0, y0, x1, y1 = (int(coords[k]) for k in range(4))
            line_segments.append(
                (
                    round((x0 / max(w, 1)) * 100.0, 2),
                    round((y0 / max(h, 1)) * 100.0, 2),
                    round((x1 / max(w, 1)) * 100.0, 2),
                    round((y1 / max(h, 1)) * 100.0, 2),
                )
            )

    # Detect interior line-segment intersections (crossings without a junction dot).
    crossings = _find_unmarked_crossings(line_segments, junctions)

    # Build 100x100 binary connectivity grid (including vector lines if raster is faint).
    grid = cv2.resize(wire_bw, (100, 100), interpolation=cv2.INTER_AREA)
    grid_bin = (grid > 25).astype(np.uint8)
    if vector_summary is not None:
        for ln in vector_summary.lines:
            cv2.line(
                grid_bin,
                (int(min(99, max(0, ln.x0))), int(min(99, max(0, ln.y0)))),
                (int(min(99, max(0, ln.x1))), int(min(99, max(0, ln.y1)))),
                1,
                thickness=1,
            )
    # Small closing kernel heals 1px gaps from text masking at component borders.
    grid_bin = cv2.dilate(grid_bin, np.ones((2, 2), np.uint8), iterations=1)

    return GeometricFeatures(
        junctions=junctions,
        crossings=crossings,
        arrowheads=arrowheads,
        shape_boxes=shape_boxes,
        wire_mask=grid_bin,
        line_segments=line_segments,
    )


def _segment_intersection(
    s1: tuple[float, float, float, float], s2: tuple[float, float, float, float]
) -> tuple[float, float] | None:
    x1, y1, x2, y2 = s1
    x3, y3, x4, y4 = s2
    if math.hypot(x2 - x1, y2 - y1) < 6.0 or math.hypot(x4 - x3, y4 - y3) < 6.0:
        return None
    denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    if abs(denom) < 1e-4:
        return None
    # Parametric intersection t, u in [0..1]: true X-crossings have both strictly interior.
    t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom
    u = ((x1 - x3) * (y1 - y2) - (y1 - y3) * (x1 - x2)) / denom
    if 0.08 <= t <= 0.92 and 0.08 <= u <= 0.92:
        px = x1 + t * (x2 - x1)
        py = y1 + t * (y2 - y1)
        return (round(px, 2), round(py, 2))
    return None


def _find_unmarked_crossings(
    segments: list[tuple[float, float, float, float]],
    junctions: list[tuple[float, float]],
) -> list[tuple[float, float]]:
    crossings: list[tuple[float, float]] = []
    # Cap pairwise check for worst-case dense scans.
    sample = segments[:90]
    for i in range(len(sample)):
        for j in range(i + 1, len(sample)):
            pt = _segment_intersection(sample[i], sample[j])
            if pt is None:
                continue
            if any(math.hypot(pt[0] - jx, pt[1] - jy) < 4.5 for jx, jy in junctions):
                continue
            if not any(math.hypot(pt[0] - cx, pt[1] - cy) < 4.0 for cx, cy in crossings):
                crossings.append(pt)
    return crossings


def _scale_coord(val: float, max_observed: float) -> float:
    scaled = val * 100.0 if max_observed <= 1.25 else val
    return round(max(1.0, min(99.0, scaled)), 2)


def _anchor_component(
    comp: VisionComponent,
    *,
    max_coord: float,
    ocr_tokens: list[DiagramOcrToken],
    shapes: list[tuple[float, float, float, float, str]],
    used_ocr_indices: set[int],
) -> tuple[float, float, DiagramBox | None, str | None, float]:
    """Anchor VLM component to unclaimed OCR token box / OpenCV shape when visibly supported."""
    vx = _scale_coord(comp.x_pct, max_coord)
    vy = _scale_coord(comp.y_pct, max_coord)
    inferred_kind = _norm_kind(comp.kind, f"{comp.name} {comp.label_short} {comp.role}")
    wanted = {
        t
        for t in _norm_tokens(f"{comp.name} {comp.label_short} {comp.symbol or ''}")
        if len(t) >= 2
        or (t == "v" and inferred_kind == "voltmeter")
        or (t == "a" and inferred_kind == "ammeter")
        or t in {"i", "r", "t"}
    }

    best_tok: tuple[float, int, DiagramOcrToken] | None = None
    for tidx, tok in enumerate(ocr_tokens):
        if tidx in used_ocr_indices:
            continue
        tx = (tok.x0 + tok.x1) / 2.0
        ty = (tok.y0 + tok.y1) / 2.0
        dist = math.hypot(tx - vx, ty - vy)
        t_terms = _norm_tokens(tok.text)
        matched_terms = wanted & t_terms
        overlap = len(matched_terms)
        if not overlap and comp.label_short and len(comp.label_short.strip()) >= 2:
            short_ascii = (
                unicodedata.normalize("NFKD", comp.label_short)
                .encode("ascii", "ignore")
                .decode("ascii")
                .lower()
            )
            tok_ascii = (
                unicodedata.normalize("NFKD", tok.text)
                .encode("ascii", "ignore")
                .decode("ascii")
                .lower()
            )
            if short_ascii and short_ascii in tok_ascii:
                overlap = 1
        # Match electrical unit/rating OCR tokens nearby when VLM gave generic component name.
        if not overlap and dist <= 28.0:
            tok_compact = re.sub(r"\s+", "", tok.text.lower())
            is_battery_rating = (
                inferred_kind in {"battery", "cell"}
                and re.fullmatch(r"\d+(?:\.\d+)?v", tok_compact) is not None
            )
            is_resistor_rating = inferred_kind == "resistor" and (
                "ohm" in tok_compact or re.fullmatch(r"r\d+", tok_compact) is not None
            )
            if is_battery_rating or is_resistor_rating:
                overlap = 1
        if overlap == 0:
            continue
        # Prevent isolated single-letter symbol tokens from snapping across the entire diagram.
        if (
            overlap == 1
            and all(len(t) == 1 for t in matched_terms)
            and matched_terms
            and dist > 26.0
        ):
            continue
        score = overlap * 10.0 + tok.confidence * 2.0 - dist * 0.05
        if best_tok is None or score > best_tok[0]:
            best_tok = (score, tidx, tok)

    if best_tok is not None:
        _, tidx, tok = best_tok
        used_ocr_indices.add(tidx)
        tx = round((tok.x0 + tok.x1) / 2.0, 2)
        ty = round((tok.y0 + tok.y1) / 2.0, 2)
        box = DiagramBox(
            x0=max(0.0, round(tok.x0 - 3.0, 2)),
            y0=max(0.0, round(tok.y0 - 3.0, 2)),
            x1=min(100.0, round(tok.x1 + 3.0, 2)),
            y1=min(100.0, round(tok.y1 + 3.0, 2)),
        )
        return tx, ty, box, tok.text, tok.confidence

    # Check nearby CV shape center if within 18% radius.
    nearest_shape: tuple[float, tuple[float, float, float, float, str]] | None = None
    for shp in shapes:
        sx = (shp[0] + shp[2]) / 2.0
        sy = (shp[1] + shp[3]) / 2.0
        dist = math.hypot(sx - vx, sy - vy)
        if dist < 18.0 and (nearest_shape is None or dist < nearest_shape[0]):
            nearest_shape = (dist, shp)

    if nearest_shape is not None:
        shp = nearest_shape[1]
        return (
            round((shp[0] + shp[2]) / 2.0, 2),
            round((shp[1] + shp[3]) / 2.0, 2),
            DiagramBox(x0=shp[0], y0=shp[1], x1=shp[2], y1=shp[3]),
            None,
            0.78,
        )

    return (
        vx,
        vy,
        DiagramBox(
            x0=max(0.0, round(vx - 6.0, 2)),
            y0=max(0.0, round(vy - 6.0, 2)),
            x1=min(100.0, round(vx + 6.0, 2)),
            y1=min(100.0, round(vy + 6.0, 2)),
        ),
        None,
        0.65 if not comp.uncertain else 0.45,
    )


def _trace_pixel_or_vector_path(
    src: DiagramNode,
    dst: DiagramNode,
    other_nodes: list[DiagramNode],
    geom: GeometricFeatures,
) -> tuple[bool, bool, bool, list[tuple[float, float]]]:
    """Trace actual pixel/vector wire connectivity between src and dst.

    Returns (path_found, passes_unmarked_crossing, has_arrowhead_near_dst, via_points).
    """
    if geom.wire_mask is None:
        return (False, False, False, [])

    grid = geom.wire_mask.copy()
    # Block interiors of OTHER nodes so paths can't sneak blindly through unrelated parts.
    for other in other_nodes:
        if other.id in {src.id, dst.id}:
            continue
        ox0 = max(0, int(other.x) - 3)
        oy0 = max(0, int(other.y) - 3)
        ox1 = min(99, int(other.x) + 3)
        oy1 = min(99, int(other.y) + 3)
        grid[oy0 : oy1 + 1, ox0 : ox1 + 1] = 0

    def seed_cells(node: DiagramNode) -> set[tuple[int, int]]:
        seeds: set[tuple[int, int]] = set()
        if node.bbox is not None:
            x0 = max(0, int(node.bbox.x0) - 4)
            y0 = max(0, int(node.bbox.y0) - 4)
            x1 = min(99, int(node.bbox.x1) + 4)
            y1 = min(99, int(node.bbox.y1) + 4)
        else:
            x0 = max(0, int(node.x) - 7)
            y0 = max(0, int(node.y) - 7)
            x1 = min(99, int(node.x) + 7)
            y1 = min(99, int(node.y) + 7)
        for yy in range(y0, y1 + 1):
            for xx in range(x0, x1 + 1):
                if grid[yy, xx]:
                    seeds.add((xx, yy))
        return seeds

    starts = seed_cells(src)
    targets = seed_cells(dst)
    if not starts or not targets:
        return (False, False, False, [])

    # BFS over connected foreground wire cells.
    parent: dict[tuple[int, int], tuple[int, int] | None] = dict.fromkeys(starts)
    queue: deque[tuple[int, int]] = deque(starts)
    hit: tuple[int, int] | None = None
    while queue:
        cx, cy = queue.popleft()
        if (cx, cy) in targets:
            hit = (cx, cy)
            break
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                if dx == 0 and dy == 0:
                    continue
                nx, ny = cx + dx, cy + dy
                if 0 <= nx < 100 and 0 <= ny < 100 and grid[ny, nx] and (nx, ny) not in parent:
                    parent[(nx, ny)] = (cx, cy)
                    queue.append((nx, ny))

    if hit is None:
        return (False, False, False, [])

    # Reconstruct path and check for unmarked crossings or arrowheads.
    path: list[tuple[int, int]] = []
    cur: tuple[int, int] | None = hit
    while cur is not None:
        path.append(cur)
        cur = parent[cur]
    path.reverse()

    passes_crossing = any(
        math.hypot(px - cx, py - cy) < 4.5 for px, py in path for cx, cy in geom.crossings
    )
    has_arrow = any(
        math.hypot(ax - dst.x, ay - dst.y) < 15.0
        or any(math.hypot(px - ax, py - ay) < 5.0 for px, py in path)
        for ax, ay in geom.arrowheads
    )
    # Sample up to 3 intermediate bend points for display.
    via: list[tuple[float, float]] = []
    if len(path) >= 12:
        for frac in (0.33, 0.66):
            pt = path[int(len(path) * frac)]
            via.append((float(pt[0]), float(pt[1])))
    return (True, passes_crossing, has_arrow, via)


def _build_narrative(
    *,
    title: str,
    domain: str,
    purpose: str,
    how_it_works: str,
    directional_flow: str | None,
    nodes: list[DiagramNode],
    edges: list[DiagramEdge],
    uncertainties: list[str],
) -> str:
    parts: list[str] = [f"{title} ({domain} diagram)."]
    if purpose:
        parts.append(purpose.rstrip(".") + ".")
    if nodes:
        comp_desc = ", ".join(
            f"{n.label}{' (unverified)' if not n.verified else ''}" for n in nodes[:12]
        )
        parts.append(f"Components: {comp_desc}.")
    if edges:
        by_id = {n.id: n for n in nodes}
        observed = [
            e for e in edges if e.evidence_basis in {"directly_observed", "geometric_pixel"}
        ]
        inferred = [e for e in edges if e.evidence_basis == "model_inferred"]
        uncertain = [e for e in edges if e.evidence_basis == "uncertain"]
        if observed:
            links = "; ".join(
                f"{by_id[e.source].label} to {by_id[e.target].label}"
                for e in observed[:8]
                if e.source in by_id and e.target in by_id
            )
            if links:
                parts.append(f"Observed connections: {links}.")
        if inferred:
            links = "; ".join(
                f"{by_id[e.source].label} to {by_id[e.target].label}"
                for e in inferred[:8]
                if e.source in by_id and e.target in by_id
            )
            if links:
                parts.append(f"AI-inferred connections (verify visually): {links}.")
        if uncertain:
            links = "; ".join(
                f"{by_id[e.source].label} to {by_id[e.target].label}"
                for e in uncertain[:6]
                if e.source in by_id and e.target in by_id
            )
            if links:
                parts.append(f"Uncertain connections: {links}.")
    if directional_flow:
        parts.append(f"Flow: {directional_flow.rstrip('.')}.")
    if how_it_works:
        parts.append(how_it_works.rstrip(".") + ".")
    if uncertainties:
        parts.append("Uncertainties: " + "; ".join(uncertainties[:5]).rstrip(".") + ".")
    return " ".join(parts)


def build_and_validate_diagram(
    *,
    candidate: ExtractedCandidate,
    ocr_result: DiagramOcrResult,
    vision: VisionAnalysisOutcome,
    chapter_id: int,
    pipeline_version: str,
    analyzed_at: str,
    processing_ms: int,
    job_id: str | None = None,
    confidence_threshold: float = 0.80,
) -> Diagram:
    """Fuse Stage A-D outputs with Stage E geometric checks into a validated Diagram."""
    geom = _extract_geometry(candidate.crop_png, ocr_result.tokens, candidate.vector_summary)
    crop_url = f"/api/chapters/{chapter_id}/diagrams/{candidate.diagram_id}/crop.png"
    uncertainties: list[str] = []
    if candidate.needs_review:
        uncertainties.append(
            "Diagram region boundary had moderate detection confidence;"
            " confirm against source page."
        )
    if geom.crossings:
        uncertainties.append(
            f"Detected {len(geom.crossings)} wire/line crossing(s) without explicit junction dots;"
            " connectivity at crossings is treated as uncertain."
        )
    if ocr_result.status == "unavailable":
        uncertainties.append("Local OCR engine was unavailable; text labels could not be checked.")
    elif ocr_result.status == "failed":
        uncertainties.append(f"Local OCR failed ({ocr_result.error or 'unknown error'}).")

    # Handle unavailable / failed local vision cleanly without fabricating results.
    if vision.status != "ok" or vision.payload is None:
        status: DiagramAnalysisStatus
        if vision.status in {"runtime_unavailable", "model_unavailable"}:
            status = "model_unavailable"
        elif ocr_result.status == "ok" and ocr_result.tokens:
            status = "partial"
        elif ocr_result.status == "unavailable":
            status = "ocr_unavailable"
        else:
            status = "failed"

        # Expose genuine OCR-detected label nodes at their real coordinates (never fake grid/demo).
        ocr_nodes: list[DiagramNode] = []
        for idx, tok in enumerate(ocr_result.tokens[:24], start=1):
            if not re.search(r"[A-Za-z0-9\u03a9]", tok.text):
                continue
            cx = round((tok.x0 + tok.x1) / 2.0, 2)
            cy = round((tok.y0 + tok.y1) / 2.0, 2)
            ocr_nodes.append(
                DiagramNode(
                    id=f"ocr-{idx}",
                    kind="label",
                    label=tok.text,
                    label_short=tok.text[:16],
                    x=cx,
                    y=cy,
                    verified=False,
                    page=candidate.page,
                    detail=f"OCR-extracted label '{tok.text}' (confidence {tok.confidence:.0%}).",
                    ocr_text=tok.text,
                    confidence=tok.confidence,
                    verification_state="ocr-checked",
                    bbox=DiagramBox(x0=tok.x0, y0=tok.y0, x1=tok.x1, y1=tok.y1),
                    uncertain=tok.confidence < confidence_threshold,
                    evidence_basis=(
                        "directly_observed" if tok.source == "pdf-text" else "geometric_pixel"
                    ),
                )
            )

        title = candidate.caption or f"Diagram on page {candidate.page}"
        if vision.error_message:
            uncertainties.append(vision.error_message)
        summary = (
            f"Local OCR extracted {len(ocr_nodes)} label(s); "
            f"visual AI analysis could not complete ({vision.error_message or status})."
            if ocr_nodes
            else (vision.error_message or "Diagram analysis failed.")
        )
        return Diagram(
            id=candidate.diagram_id,
            title=title[:160],
            page=candidate.page,
            summary=summary,
            nodes=ocr_nodes,
            edges=[],
            domain=candidate.initial_domain,
            origin="ocr-checked" if ocr_nodes else "model-proposed",
            status=status,
            source_type=candidate.source_type,
            section_label=candidate.section_label,
            bbox=candidate.bbox,
            crop_url=crop_url,
            crop_hash=candidate.crop_hash,
            detection_method=candidate.detection_method,
            detection_confidence=candidate.detection_confidence,
            needs_review=True,
            ocr=ocr_result,
            explanation=DiagramExplanation(
                purpose="",
                how_it_works="",
                narrative=summary,
                uncertainties=uncertainties,
                missing_info=["Visual interpretation unavailable."],
            ),
            visible_title=candidate.caption,
            visible_labels=[t.text for t in ocr_result.tokens],
            uncertainties=uncertainties,
            missing_info=["Visual model interpretation could not complete."],
            model_id=vision.model_id or None,
            pipeline_version=pipeline_version,
            cached=False,
            analyzed_at=analyzed_at,
            processing_ms=processing_ms,
            error_code=vision.error_code,
            error_message=vision.error_message,
            analysis_job_id=job_id,
        )

    payload = vision.payload
    domain = _norm_domain(payload.diagram_type, candidate.initial_domain)
    max_coord = max([max(c.x_pct, c.y_pct) for c in payload.components] or [100.0])

    def _is_degenerate_coords(comps: list[VisionComponent]) -> bool:
        if len(comps) <= 1:
            return False
        pts = [(c.x_pct, c.y_pct) for c in comps]
        spread = (
            max(p[0] for p in pts)
            - min(p[0] for p in pts)
            + max(p[1] for p in pts)
            - min(p[1] for p in pts)
        )
        return spread < 6.0

    degenerate_coords = _is_degenerate_coords(payload.components)
    used_shape_indices: set[int] = set()
    used_ocr_indices: set[int] = set()

    nodes: list[DiagramNode] = []
    name_to_id: dict[str, str] = {}
    used_ids: set[str] = set()

    for idx, comp in enumerate(payload.components, start=1):
        nid = _slug(comp.name, idx)
        while nid in used_ids:
            nid = f"{nid}-{idx}"
        used_ids.add(nid)

        x, y, box, matched_ocr, base_conf = _anchor_component(
            comp,
            max_coord=max_coord,
            ocr_tokens=ocr_result.tokens,
            shapes=geom.shape_boxes,
            used_ocr_indices=used_ocr_indices,
        )
        if matched_ocr is None and degenerate_coords:
            # Spread across unclaimed CV shape regions when VLM returned collapsed coordinates.
            avail_shapes = [
                (si, shp) for si, shp in enumerate(geom.shape_boxes) if si not in used_shape_indices
            ]
            if avail_shapes:
                si, shp = avail_shapes[0]
                used_shape_indices.add(si)
                x = round((shp[0] + shp[2]) / 2.0, 2)
                y = round((shp[1] + shp[3]) / 2.0, 2)
                box = DiagramBox(x0=shp[0], y0=shp[1], x1=shp[2], y1=shp[3])
                base_conf = min(base_conf, 0.7)
            else:
                x = round(20.0 + ((idx - 1) * 28.0) % 68.0, 2)
                y = round(25.0 + (((idx - 1) // 3) * 32.0) % 55.0, 2)
                box = DiagramBox(
                    x0=max(0.0, round(x - 7.0, 2)),
                    y0=max(0.0, round(y - 7.0, 2)),
                    x1=min(100.0, round(x + 7.0, 2)),
                    y1=min(100.0, round(y + 7.0, 2)),
                )
                base_conf = min(base_conf, 0.55)
        # Cross-check VLM label against OCR without letting VLM overwrite OCR.
        ocr_text = matched_ocr
        conf = base_conf
        if comp.uncertain:
            conf = min(conf, 0.6)
        if ocr_result.tokens and matched_ocr is None and comp.label_short:
            conf = min(conf, 0.72)
            if not comp.uncertain:
                uncertainties.append(
                    f"Component '{comp.name}' was visually proposed but not confirmed by OCR text."
                )

        ev_basis: EvidenceBasis = (
            "directly_observed"
            if matched_ocr is not None and conf >= 0.7
            else ("geometric_pixel" if box is not None and not comp.uncertain else "uncertain")
        )
        node = DiagramNode(
            id=nid,
            kind=_norm_kind(
                comp.kind,
                f"{comp.name} {comp.label_short} {comp.symbol or ''} {comp.role}",
            ),
            label=comp.name,
            label_short=(comp.label_short or comp.name)[:40],
            x=x,
            y=y,
            verified=False,
            page=candidate.page,
            detail=comp.role or f"{comp.name} on page {candidate.page}",
            ocr_text=ocr_text,
            confidence=round(conf, 4),
            verification_state="local-vision",
            bbox=box,
            symbol=comp.symbol,
            uncertain=comp.uncertain or conf < confidence_threshold,
            evidence_basis=ev_basis,
        )
        nodes.append(node)
        name_to_id[comp.name.lower()] = nid
        if comp.label_short:
            name_to_id.setdefault(comp.label_short.lower(), nid)

    def resolve_node_id(raw_name: str) -> str | None:
        low = raw_name.strip().lower()
        if low in name_to_id:
            return name_to_id[low]
        q_terms = _norm_tokens(low)
        best: tuple[int, str] | None = None
        for node in nodes:
            overlap = len(q_terms & _norm_tokens(f"{node.label} {node.label_short}"))
            if overlap > 0 and (best is None or overlap > best[0]):
                best = (overlap, node.id)
        return best[1] if best else None

    by_id = {n.id: n for n in nodes}
    edges: list[DiagramEdge] = []
    seen_pairs: set[tuple[str, str]] = set()

    for eidx, rel in enumerate(payload.relationships, start=1):
        src_id = resolve_node_id(rel.source)
        dst_id = resolve_node_id(rel.target)
        if src_id is None or dst_id is None or src_id == dst_id:
            if rel.source and rel.target:
                uncertainties.append(
                    f"Proposed relationship '{rel.source} -> {rel.target}' could not be anchored "
                    "to extracted components."
                )
            continue
        pair = (src_id, dst_id)
        if pair in seen_pairs:
            continue
        seen_pairs.add(pair)

        src_node = by_id[src_id]
        dst_node = by_id[dst_id]
        traced, passes_crossing, has_arrow, via = _trace_pixel_or_vector_path(
            src_node, dst_node, nodes, geom
        )

        ev_details: list[str] = []
        if rel.uncertain:
            ev_basis_e: EvidenceBasis = "uncertain"
            ver_status: RelationshipVerificationStatus = "uncertain"
            e_conf = 0.45
            ev_details.append("model_marked_uncertain")
        elif traced and passes_crossing:
            ev_basis_e = "uncertain"
            ver_status = "uncertain"
            e_conf = 0.52
            ev_details.append("cv_path_crosses_unmarked_intersection")
            uncertainties.append(
                f"Connection between '{src_node.label}' and '{dst_node.label}' crosses another "
                "line without a junction marker and cannot be verified."
            )
        elif (
            traced
            and candidate.vector_summary is not None
            and len(candidate.vector_summary.lines) >= 2
        ):
            ev_basis_e = "directly_observed"
            ver_status = "visually_verified"
            e_conf = 0.88 if not (src_node.uncertain or dst_node.uncertain) else 0.72
            ev_details.append("vector_and_pixel_path_traced")
            if has_arrow:
                ev_details.append("arrowhead_detected")
        elif traced:
            ev_basis_e = "geometric_pixel"
            ver_status = "geometric_supported"
            e_conf = 0.80 if not (src_node.uncertain or dst_node.uncertain) else 0.66
            ev_details.append("opencv_pixel_path_traced")
            if has_arrow:
                ev_details.append("arrowhead_detected")
        else:
            # Never convert an untraced model guess into a verified relationship!
            ev_basis_e = "model_inferred"
            ver_status = "model_inferred"
            e_conf = 0.58
            ev_details.append("vision_model_interpretation_only")

        is_verified_conn = ver_status in {
            "visually_verified",
            "geometric_supported",
            "teacher_verified",
        }
        raw_desc = (rel.description or rel.relation or "").strip()
        if not is_verified_conn and "not verified" not in raw_desc.lower():
            desc = (
                f"{raw_desc} — Connection not verified from the available diagram."
                if raw_desc
                else "Connection not verified from the available diagram."
            )
        else:
            desc = raw_desc or rel.relation

        edges.append(
            DiagramEdge(
                id=f"e{eidx}",
                source=src_id,
                target=dst_id,
                via=via,
                connection_type=rel.relation,
                direction=rel.direction or ("directed" if has_arrow else None),
                confidence=round(e_conf, 4),
                verified=False,
                verification_state=(
                    "cloud-openrouter"
                    if vision.model_id.startswith("openrouter:")
                    else "local-vision"
                ),
                evidence_basis=ev_basis_e,
                evidence_details=ev_details,
                verification_status=ver_status,
                description=desc,
            )
        )

    all_uncertainties = list(dict.fromkeys([*payload.uncertainties, *uncertainties]))
    missing = list(dict.fromkeys(payload.missing_or_unreadable))
    if domain in {"chart", "graph"} and not any(
        "value" in u.lower() or "numeric" in u.lower() for u in all_uncertainties
    ):
        all_uncertainties.append(
            "Numeric values on plotted curves/bars are approximate unless explicitly printed."
        )

    title = (
        payload.visible_title
        or candidate.caption
        or f"{domain.capitalize()} diagram on page {candidate.page}"
    )[:160]
    narrative = _build_narrative(
        title=title,
        domain=domain,
        purpose=payload.purpose,
        how_it_works=payload.how_it_works,
        directional_flow=payload.directional_flow,
        nodes=nodes,
        edges=edges,
        uncertainties=all_uncertainties,
    )
    needs_review = (
        candidate.needs_review
        or any(n.uncertain for n in nodes)
        or any(e.evidence_basis in {"model_inferred", "uncertain"} for e in edges)
        or bool(all_uncertainties)
    )
    final_status: DiagramAnalysisStatus = (
        "partial"
        if ocr_result.status in {"unavailable", "failed"}
        else ("needs_review" if not nodes else "complete")
    )

    diag_origin = (
        "cloud-openrouter" if vision.model_id.startswith("openrouter:") else "local-vision"
    )
    return Diagram(
        id=candidate.diagram_id,
        title=title,
        page=candidate.page,
        summary=payload.purpose or narrative[:300],
        nodes=nodes,
        edges=edges,
        domain=domain,
        origin=diag_origin,
        status=final_status,
        source_type=candidate.source_type,
        section_label=candidate.section_label,
        bbox=candidate.bbox,
        crop_url=crop_url,
        crop_hash=candidate.crop_hash,
        detection_method=candidate.detection_method,
        detection_confidence=candidate.detection_confidence,
        needs_review=needs_review,
        ocr=ocr_result,
        explanation=DiagramExplanation(
            purpose=payload.purpose,
            how_it_works=payload.how_it_works,
            directional_flow=payload.directional_flow,
            narrative=narrative,
            working_steps=[s.strip()[:300] for s in payload.working_explanation if s.strip()][:8],
            important_observations=[
                o.strip()[:300] for o in payload.important_observations if o.strip()
            ][:8],
            uncertainties=all_uncertainties,
            missing_info=missing,
        ),
        visible_title=payload.visible_title,
        visible_labels=list(
            dict.fromkeys([*payload.visible_labels, *(t.text for t in ocr_result.tokens)])
        ),
        uncertainties=all_uncertainties,
        missing_info=missing,
        model_id=vision.model_id,
        pipeline_version=pipeline_version,
        cached=False,
        analyzed_at=analyzed_at,
        processing_ms=processing_ms,
        error_code=None,
        error_message=None,
        analysis_job_id=job_id,
    )
