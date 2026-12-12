"""Reproducible local diagram evaluation harness against visually verified ground truth.

Measures diagram detection precision/recall, OCR character error rate (CER), component P/R,
label accuracy, relationship P/R & connection correctness, uncertainty handling, latency,
and failure rate across real textbook/report diagrams and supplementary canonical PDFs.

Run from apps/server:
  .venv/bin/python scripts/evaluate_diagrams.py --output-dir ../../docs/benchmarks/diagram-eval
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import time
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from saha_server.config import REPO_ROOT, Settings
from saha_server.diagram_config import load_diagram_vision_settings
from saha_server.diagram_pipeline.extractor import (
    ExtractedCandidate,
    _normalize_crop_png,
    extract_pdf_diagram_candidates,
)
from saha_server.diagram_pipeline.ocr import run_diagram_ocr
from saha_server.diagram_pipeline.topology import build_and_validate_diagram
from saha_server.diagram_pipeline.vision import (
    analyze_with_local_vision_sync,
    check_local_vision_runtime,
)
from saha_server.repository import now_iso
from saha_server.schemas import Diagram, DiagramNode


def _norm(text: str) -> str:
    ascii_txt = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    return " ".join(re.findall(r"[a-z0-9]+", ascii_txt.lower()))


def _levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        curr = [i]
        for j, cb in enumerate(b, start=1):
            cost = 0 if ca == cb else 1
            curr.append(min(curr[-1] + 1, prev[j] + 1, prev[j - 1] + cost))
        prev = curr
    return prev[-1]


def _token_ocr_cer(expected_tokens: list[str], ocr_tokens: list[str]) -> float:
    """Estimate character error rate by aligning each expected label to best OCR span/blob."""
    if not expected_tokens:
        return 0.0
    norm_ocr = [_norm(t) for t in ocr_tokens if _norm(t)]
    full_blob = " ".join(norm_ocr)
    total_chars = 0
    total_edits = 0
    for exp in expected_tokens:
        exp_n = _norm(exp)
        if not exp_n:
            continue
        total_chars += len(exp_n)
        if exp_n in full_blob.replace(" ", "") or exp_n in full_blob.split():
            continue
        best = len(exp_n)
        for cand in norm_ocr:
            if exp_n in cand:
                best = 0
                break
            best = min(best, _levenshtein(exp_n, cand))
        # Also test adjacent 2-token window in OCR output.
        for i in range(len(norm_ocr) - 1):
            pair = f"{norm_ocr[i]} {norm_ocr[i + 1]}"
            if exp_n in pair:
                best = 0
                break
            best = min(best, _levenshtein(exp_n, pair))
        total_edits += min(best, len(exp_n))
    return round(total_edits / max(1, total_chars), 4)


def _match_node(
    exp: dict[str, Any], nodes: list[DiagramNode], used: set[str]
) -> DiagramNode | None:
    best: tuple[float, DiagramNode] | None = None
    terms = [_norm(t) for t in exp.get("terms", []) if _norm(t)]
    kinds = set(exp.get("kind", []))
    for node in nodes:
        if node.id in used:
            continue
        blob = _norm(f"{node.label} {node.label_short} {node.ocr_text or ''} {node.symbol or ''}")
        blob_words = set(blob.split())
        score = 0.0
        for term in terms:
            if term in blob_words or (len(term) >= 2 and term in blob):
                score += 2.0
        if node.kind in kinds:
            score += 1.0
        if score >= 2.0 and (best is None or score > best[0]):
            best = (score, node)
    return best[1] if best is not None else None


@dataclass
class DetectionPageEval:
    page_id: str
    page: int
    expected: int
    detected: int
    tp: int
    fp: int
    fn: int


def evaluate_detection(
    gt_pages: list[dict[str, Any]], *, dpi: int, max_dim: int
) -> tuple[list[DetectionPageEval], dict[str, Any]]:
    rows: list[DetectionPageEval] = []
    skipped = 0
    for entry in gt_pages:
        rel = entry.get("pdf_relpath") or entry.get("optional_data_file")
        if not rel:
            continue
        path = REPO_ROOT / rel
        if not path.is_file():
            skipped += 1
            continue
        raw = path.read_bytes()
        sha = hashlib.sha256(raw).hexdigest()
        page_num = int(entry["page"])
        cands = extract_pdf_diagram_candidates(
            raw, sha, page_numbers=[page_num], dpi=dpi, max_dim=max_dim
        )
        expected = int(entry["expected_count"])
        detected = len(cands)
        tp = min(expected, detected)
        fp = max(0, detected - expected)
        fn = max(0, expected - detected)
        rows.append(
            DetectionPageEval(
                page_id=str(entry["id"]),
                page=page_num,
                expected=expected,
                detected=detected,
                tp=tp,
                fp=fp,
                fn=fn,
            )
        )
    tp_sum = sum(r.tp for r in rows)
    fp_sum = sum(r.fp for r in rows)
    fn_sum = sum(r.fn for r in rows)
    precision = tp_sum / max(1, tp_sum + fp_sum)
    recall = tp_sum / max(1, tp_sum + fn_sum)
    summary = {
        "pages_evaluated": len(rows),
        "pages_skipped_missing_local_file": skipped,
        "tp": tp_sum,
        "fp": fp_sum,
        "fn": fn_sum,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
    }
    return rows, summary


def evaluate_case(
    case: dict[str, Any],
    *,
    settings: Settings,
    dpi: int,
    max_dim: int,
) -> dict[str, Any]:
    path = REPO_ROOT / case["path"]
    t0 = time.monotonic()
    vs = load_diagram_vision_settings(settings)
    if case["source_kind"] == "pdf_page":
        raw = path.read_bytes()
        sha = hashlib.sha256(raw).hexdigest()
        cands = extract_pdf_diagram_candidates(
            raw, sha, page_numbers=[int(case.get("page", 1))], dpi=dpi, max_dim=max_dim
        )
        idx = int(case.get("candidate_index", 0))
        if idx >= len(cands):
            return {
                "id": case["id"],
                "category": case["category"],
                "status": "failed",
                "error": "No diagram candidate extracted from PDF page.",
                "latency_ms": int((time.monotonic() - t0) * 1000),
            }
        cand = cands[idx]
    else:
        crop_raw = path.read_bytes()
        crop_png, crop_hash = _normalize_crop_png(crop_raw, max_dim=max_dim)
        cand = ExtractedCandidate(
            diagram_id=str(case["id"]),
            doc_sha256=crop_hash,
            page=1,
            source_type="pdf",
            section_label=str(case.get("caption") or case["id"]),
            caption=case.get("caption"),
            bbox=None,
            crop_png=crop_png,
            crop_hash=crop_hash,
            detection_method="eval-extracted-crop",
            detection_confidence=0.95,
            initial_domain="other",
            needs_review=False,
        )

    ocr_res = run_diagram_ocr(
        cand.crop_png,
        language=settings.ocr_language,
        dpi=vs.diagram_crop_dpi,
        timeout_seconds=settings.ocr_timeout_seconds,
        native_spans=cand.native_text_spans,
    )
    vision = analyze_with_local_vision_sync(
        cand.crop_png,
        vision_settings=vs,
        ollama_base_url=vs.effective_base_url(settings),
        keep_alive=settings.ollama_keep_alive,
        caption=cand.caption,
        section_label=cand.section_label,
        ocr_result=ocr_res,
    )
    latency_ms = int((time.monotonic() - t0) * 1000)
    diagram: Diagram = build_and_validate_diagram(
        candidate=cand,
        ocr_result=ocr_res,
        vision=vision,
        chapter_id=0,
        pipeline_version=vs.diagram_pipeline_version,
        analyzed_at=now_iso(),
        processing_ms=latency_ms,
        confidence_threshold=settings.diagram_confidence_threshold,
    )

    exp_comps: list[dict[str, Any]] = case.get("expected_components", [])
    used_nodes: set[str] = set()
    gt_to_pred: dict[str, str] = {}
    label_correct = 0
    for exp in exp_comps:
        matched = _match_node(exp, diagram.nodes, used_nodes)
        if matched is not None:
            used_nodes.add(matched.id)
            gt_to_pred[str(exp["id"])] = matched.id
            if matched.kind in set(exp.get("kind", [])):
                label_correct += 1

    comp_tp = len(gt_to_pred)
    comp_fp = max(0, len(diagram.nodes) - comp_tp)
    comp_fn = max(0, len(exp_comps) - comp_tp)
    comp_prec = comp_tp / max(1, len(diagram.nodes)) if exp_comps else 1.0
    comp_rec = comp_tp / max(1, len(exp_comps)) if exp_comps else 1.0
    label_acc = label_correct / max(1, len(exp_comps)) if exp_comps else 1.0

    # Relationships (undirected structural matching via aligned ground-truth nodes).
    exp_edges = [frozenset(pair) for pair in case.get("expected_edges", [])]
    pred_pairs: list[tuple[frozenset[str], bool]] = []
    id_to_gt = {v: k for k, v in gt_to_pred.items()}
    for edge in diagram.edges:
        g_src = id_to_gt.get(edge.source)
        g_dst = id_to_gt.get(edge.target)
        if g_src and g_dst and g_src != g_dst:
            is_verified_tier = edge.verification_status in {
                "teacher_verified",
                "visually_verified",
                "geometric_supported",
            }
            pred_pairs.append((frozenset((g_src, g_dst)), is_verified_tier))

    pred_edge_sets = {pair for pair, _ in pred_pairs}
    edge_tp = sum(1 for e in exp_edges if e in pred_edge_sets)
    edge_fp = max(0, len(pred_edge_sets) - edge_tp)
    edge_fn = max(0, len(exp_edges) - edge_tp)
    if exp_edges:
        edge_prec = edge_tp / max(1, len(pred_edge_sets)) if pred_edge_sets else 0.0
        edge_rec = edge_tp / len(exp_edges)
    else:
        edge_prec = 1.0 if len(pred_edge_sets) == 0 else 0.5
        edge_rec = 1.0

    forbidden = [frozenset(pair) for pair in case.get("forbidden_verified_edges", [])]
    forbidden_promoted = any(pair in forbidden and is_ver for pair, is_ver in pred_pairs)

    has_uncertainty_output = (
        diagram.needs_review
        or bool(diagram.uncertainties)
        or any(e.verification_status in {"uncertain", "model_inferred"} for e in diagram.edges)
        or any(n.uncertain for n in diagram.nodes)
    )
    expect_unc = bool(case.get("expect_uncertainty", False))
    uncertainty_ok = (not expect_unc or has_uncertainty_output) and (not forbidden_promoted)

    cer = _token_ocr_cer(case.get("expected_ocr_tokens", []), [t.text for t in ocr_res.tokens])
    domain_ok = diagram.domain in set(case.get("expected_domains", []))

    return {
        "id": case["id"],
        "category": case["category"],
        "status": diagram.status,
        "error_code": diagram.error_code,
        "error_message": diagram.error_message,
        "domain_predicted": diagram.domain,
        "domain_ok": domain_ok,
        "ocr_tokens": [t.text for t in ocr_res.tokens],
        "ocr_cer": cer,
        "components_expected": len(exp_comps),
        "components_predicted": len(diagram.nodes),
        "component_tp": comp_tp,
        "component_fp": comp_fp,
        "component_fn": comp_fn,
        "component_precision": round(comp_prec, 4),
        "component_recall": round(comp_rec, 4),
        "component_label_accuracy": round(label_acc, 4),
        "edges_expected": len(exp_edges),
        "edges_predicted": len(diagram.edges),
        "edge_tp": edge_tp,
        "edge_fp": edge_fp,
        "edge_fn": edge_fn,
        "relationship_precision": round(edge_prec, 4),
        "relationship_recall": round(edge_rec, 4),
        "forbidden_crossing_promoted": forbidden_promoted,
        "uncertainty_expected": expect_unc,
        "uncertainty_handled": uncertainty_ok,
        "latency_ms": latency_ms,
        "predicted_nodes": [n.label for n in diagram.nodes],
        "predicted_edges": [
            {
                "source": e.source,
                "target": e.target,
                "status": e.verification_status,
                "basis": e.evidence_basis,
            }
            for e in diagram.edges
        ],
        "uncertainties": diagram.uncertainties,
    }


def _render_markdown(report: dict[str, Any]) -> str:
    det = report["detection"]
    agg = report["summary"]
    lines = [
        "# SAHA Local Diagram Pipeline Evaluation Report",
        "",
        f"- Run timestamp: `{report['timestamp']}`",
        f"- Vision runtime: `{report['runtime']['model_name']}` "
        f"(available={report['runtime']['model_available']}, device={report['runtime']['device']})",
        f"- OCR engine: `{report['runtime']['ocr_engine']}`",
        f"- Ohm's Law fixture finding: {report['ohms_law_fixture_finding']}",
        "",
        "## Summary Metrics",
        "",
        f"- **Diagram detection precision / recall:** {det['precision']:.1%} / {det['recall']:.1%} "
        f"(TP={det['tp']}, FP={det['fp']}, FN={det['fn']} across {det['pages_evaluated']} pages)",
        f"- **OCR mean CER (on annotated label tokens):** {agg['mean_ocr_cer']:.1%}",
        f"- **Component precision / recall:** {agg['component_precision']:.1%} / "
        f"{agg['component_recall']:.1%}",
        f"- **Component kind/label accuracy:** {agg['component_label_accuracy']:.1%}",
        f"- **Relationship precision / recall:** {agg['relationship_precision']:.1%} / "
        f"{agg['relationship_recall']:.1%}",
        f"- **Connection correctness (uncertainty + crossing safety):** "
        f"{agg['uncertainty_accuracy']:.1%}",
        f"- **Domain classification accuracy:** {agg['domain_accuracy']:.1%}",
        (
            f"- **Mean / max inference latency:** "
            f"{agg['mean_latency_ms']} ms / {agg['max_latency_ms']} ms"
        ),
        (
            f"- **Failure rate:** {agg['failure_rate']:.1%} "
            f"({agg['failed_cases']}/{agg['total_cases']})"
        ),
        "",
        "## Per-Diagram Results",
        "",
        "| Case | Category | Status | Domain | OCR CER | Comp P/R | Rel P/R "
        "| Uncertainty OK | Latency (ms) |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in report["cases"]:
        if "component_precision" not in r:
            lines.append(
                f"| `{r['id']}` | {r['category']} | {r['status']} | — | — | — | — | — "
                f"| {r['latency_ms']} |"
            )
            continue
        lines.append(
            f"| `{r['id']}` | {r['category']} | `{r['status']}` | "
            f"{r['domain_predicted']} ({'ok' if r['domain_ok'] else 'miss'}) | "
            f"{r['ocr_cer']:.1%} | "
            f"{r['component_precision']:.2f}/{r['component_recall']:.2f} | "
            f"{r['relationship_precision']:.2f}/{r['relationship_recall']:.2f} | "
            f"{'PASS' if r['uncertainty_handled'] else 'FAIL'} | "
            f"{r['latency_ms']} |"
        )
    lines.append("")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="Evaluate local diagram analysis pipeline.")
    parser.add_argument(
        "--ground-truth",
        type=Path,
        default=REPO_ROOT / "fixtures" / "diagrams" / "evaluation" / "ground_truth.json",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=REPO_ROOT / "docs" / "benchmarks" / "diagram-eval",
    )
    args = parser.parse_args()

    gt = json.loads(args.ground_truth.read_text(encoding="utf-8"))
    settings = Settings(diagram="ocr")
    vs = load_diagram_vision_settings(settings)
    check = check_local_vision_runtime(
        vs.effective_base_url(settings), vs.diagram_vision_model, use_cache=False
    )

    det_rows, det_summary = evaluate_detection(
        gt.get("detection_pages", []),
        dpi=vs.diagram_crop_dpi,
        max_dim=vs.diagram_max_crop_dim,
    )
    case_results = [
        evaluate_case(
            c, settings=settings, dpi=vs.diagram_crop_dpi, max_dim=vs.diagram_max_crop_dim
        )
        for c in gt["cases"]
    ]

    valid = [r for r in case_results if "component_precision" in r]
    failed = sum(
        1 for r in case_results if r["status"] in {"failed", "model_unavailable", "ocr_unavailable"}
    )
    comp_tp = sum(r["component_tp"] for r in valid)
    comp_pred = sum(r["components_predicted"] for r in valid)
    comp_exp = sum(r["components_expected"] for r in valid)
    edge_tp = sum(r["edge_tp"] for r in valid)
    edge_fn = sum(r["edge_fn"] for r in valid)
    edge_fp = sum(r["edge_fp"] for r in valid)

    summary = {
        "total_cases": len(case_results),
        "failed_cases": failed,
        "failure_rate": round(failed / max(1, len(case_results)), 4),
        "mean_ocr_cer": round(sum(r["ocr_cer"] for r in valid) / max(1, len(valid)), 4),
        "component_precision": round(comp_tp / max(1, comp_pred), 4),
        "component_recall": round(comp_tp / max(1, comp_exp), 4),
        "component_label_accuracy": round(
            sum(r["component_label_accuracy"] for r in valid) / max(1, len(valid)), 4
        ),
        "relationship_precision": round(edge_tp / max(1, edge_tp + edge_fp), 4),
        "relationship_recall": round(edge_tp / max(1, edge_tp + edge_fn), 4),
        "uncertainty_accuracy": round(
            sum(1 for r in valid if r["uncertainty_handled"]) / max(1, len(valid)), 4
        ),
        "domain_accuracy": round(sum(1 for r in valid if r["domain_ok"]) / max(1, len(valid)), 4),
        "mean_latency_ms": round(
            sum(r["latency_ms"] for r in case_results) / max(1, len(case_results))
        ),
        "max_latency_ms": max((r["latency_ms"] for r in case_results), default=0),
    }

    report = {
        "timestamp": now_iso(),
        "ohms_law_fixture_finding": gt["ohms_law_fixture_finding"],
        "runtime": {
            "runtime_available": check.runtime_available,
            "model_available": check.model_available,
            "model_name": vs.diagram_vision_model,
            "device": check.device,
            "ocr_engine": "tesseract",
        },
        "detection": {
            **det_summary,
            "pages": [r.__dict__ for r in det_rows],
        },
        "summary": summary,
        "cases": case_results,
    }

    args.output_dir.mkdir(parents=True, exist_ok=True)
    json_path = args.output_dir / "evaluation_report.json"
    md_path = args.output_dir / "evaluation_report.md"
    json_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    md_path.write_text(_render_markdown(report), encoding="utf-8")
    print(f"Wrote {json_path} and {md_path}")
    print(json.dumps({"detection": det_summary, "summary": summary}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
