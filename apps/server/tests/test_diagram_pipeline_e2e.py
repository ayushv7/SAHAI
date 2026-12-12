"""End-to-end integration tests for the real local multi-stage diagram analysis pipeline (§11)."""

from __future__ import annotations

import hashlib
import io
import json
import time
import urllib.error
import zipfile
from pathlib import Path

import pymupdf
import pytest
from fastapi.testclient import TestClient

from saha_server.app import create_student_app, create_teacher_app
from saha_server.config import REPO_ROOT, Settings
from saha_server.diagram_pipeline.vision import (
    check_local_vision_runtime,
    reset_vision_availability_cache,
)
from saha_server.ulr_extractor import OcrExecutionError, OcrToolUnavailableError
from tests.conftest import log_in_teacher

EVAL_DIR = REPO_ROOT / "fixtures" / "diagrams" / "evaluation"
OHMS_VISUAL_PDF = EVAL_DIR / "ohms_law_visual.pdf"
SCANNED_PDF = EVAL_DIR / "lowres_scanned_circuit.pdf"
CROSSING_PDF = EVAL_DIR / "ambiguous_crossing.pdf"
TEXT_ONLY_OHMS_PDF = REPO_ROOT / "fixtures" / "chapter" / "ohms-law.pdf"


def _make_ocr_settings(tmp_path: Path, *, app_env: str = "development") -> Settings:
    is_prod = app_env == "production"
    return Settings(
        app_env=app_env,  # type: ignore[arg-type]
        data_dir=tmp_path / "data",
        speech="whisper" if is_prod else "scripted",
        tutor="ollama" if is_prod else "cached",
        cors_origins="https://saha.local" if is_prod else "",
        diagram="ocr",
        auto_analyze_diagrams=True,
        _env_file=None,
    )


def _mock_ollama(vision_payload: dict, *, calls: list[str] | None = None, delay_s: float = 0.0):
    def _http(
        _base: str, _method: str, path: str, _payload: dict | None, _timeout: float
    ) -> tuple[int, dict]:
        if path.endswith("/api/tags"):
            return 200, {"models": [{"name": "qwen3-vl:2b"}]}
        if calls is not None:
            calls.append(path)
        if delay_s > 0:
            time.sleep(delay_s)
        return 200, {
            "model": "qwen3-vl:2b",
            "message": {"role": "assistant", "content": json.dumps(vision_payload)},
            "done_reason": "stop",
        }

    return _http


def _wait_upload(client: TestClient, job_id: str) -> dict:
    for _ in range(200):
        res = client.get(f"/api/student/documents/jobs/{job_id}").json()
        if res["status"] in {"done", "error"}:
            return res
        time.sleep(0.03)
    raise AssertionError("Upload job timed out")


def _wait_diag_job(client: TestClient, chapter_id: int, job_id: str) -> dict:
    for _ in range(600):
        job = client.get(f"/api/chapters/{chapter_id}/diagrams/jobs/{job_id}").json()
        if job["status"] in {
            "complete",
            "partial",
            "needs_review",
            "model_unavailable",
            "ocr_unavailable",
            "failed",
        }:
            return job
        time.sleep(0.05)
    raise AssertionError("Diagram job timed out")


def _sample_ohms_vision() -> dict:
    return {
        "diagram_type": "circuit",
        "visible_title": "Ohm Law test circuit",
        "visible_labels": ["6 V", "R1 10 Ohm", "V", "A"],
        "purpose": "Demonstrates Ohm's law measurement with a resistor, voltmeter, and ammeter.",
        "how_it_works": (
            "Current flows from 6 V battery through R1 and A while V measures across R1."
        ),
        "directional_flow": "Battery -> R1 -> Ammeter -> Battery",
        "components": [
            {
                "name": "Battery 6 V",
                "kind": "battery",
                "label_short": "6 V",
                "x_pct": 19,
                "y_pct": 52,
                "role": "Supplies 6 V DC.",
                "uncertain": False,
            },
            {
                "name": "Resistor R1 10 Ohm",
                "kind": "resistor",
                "label_short": "R1 10 Ohm",
                "x_pct": 48,
                "y_pct": 18,
                "role": "Limits current in the loop.",
                "uncertain": False,
            },
            {
                "name": "Voltmeter V",
                "kind": "voltmeter",
                "label_short": "V",
                "x_pct": 48,
                "y_pct": 54,
                "role": "Measures voltage in parallel across R1.",
                "uncertain": False,
            },
            {
                "name": "Ammeter A",
                "kind": "ammeter",
                "label_short": "A",
                "x_pct": 81,
                "y_pct": 54,
                "role": "Measures series loop current.",
                "uncertain": False,
            },
        ],
        "relationships": [
            {
                "source": "Battery 6 V",
                "target": "Resistor R1 10 Ohm",
                "relation": "wire",
                "description": "Battery positive connects to resistor R1.",
                "uncertain": False,
            },
            {
                "source": "Resistor R1 10 Ohm",
                "target": "Voltmeter V",
                "relation": "parallel",
                "description": "Voltmeter connects across R1.",
                "uncertain": False,
            },
        ],
        "uncertainties": [],
        "missing_or_unreadable": [],
    }


def _make_multi_diagram_pdf() -> bytes:
    doc = pymupdf.open()
    page = doc.new_page(width=612, height=792)
    page.insert_text((50, 50), "Two distinct circuits on one page", fontsize=14)
    # Diagram 1 top
    s1 = page.new_shape()
    s1.draw_rect(pymupdf.Rect(90, 90, 260, 210))
    s1.draw_rect(pymupdf.Rect(140, 80, 210, 100))
    s1.finish(color=(0, 0, 0), width=2)
    s1.commit()
    page.insert_text((160, 95), "R1", fontsize=12)
    page.insert_text((110, 232), "Fig. 1: First circuit loop", fontsize=11)
    # Diagram 2 bottom (well separated vertically)
    s2 = page.new_shape()
    s2.draw_rect(pymupdf.Rect(90, 420, 260, 560))
    s2.draw_circle((175, 420), 16)
    s2.finish(color=(0, 0, 0), width=2)
    s2.commit()
    page.insert_text((170, 425), "V", fontsize=12)
    page.insert_text((110, 585), "Fig. 2: Second circuit loop", fontsize=11)
    data = doc.tobytes()
    doc.close()
    return data


def _make_docx_with_diagram(png_bytes: bytes) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Default Extension="rels" '
            'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="png" ContentType="image/png"/>'
            "</Types>",
        )
        zf.writestr(
            "word/_rels/document.xml.rels",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId5" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" '
            'Target="media/circuit.png"/>'
            "</Relationships>",
        )
        zf.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
            'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            "<w:body>"
            '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>'
            "<w:r><w:t>1. Circuit Analysis</w:t></w:r></w:p>"
            "<w:p><w:r><w:t>The figure below shows an embedded circuit diagram.</w:t></w:r></w:p>"
            '<w:p><w:r><w:drawing><a:blip r:embed="rId5"/></w:drawing></w:r></w:p>'
            "<w:p><w:r><w:t>Fig. 1.1 Embedded DOCX Ohm Law schematic</w:t></w:r></w:p>"
            "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Component</w:t></w:r></w:p></w:tc>"
            "<w:tc><w:p><w:r><w:t>Value</w:t></w:r></w:p></w:tc></w:tr>"
            "<w:tr><w:tc><w:p><w:r><w:t>Battery</w:t></w:r></w:p></w:tc>"
            "<w:tc><w:p><w:r><w:t>6 V</w:t></w:r></w:p></w:tc></w:tr></w:tbl>"
            "</w:body></w:document>",
        )
        zf.writestr("word/media/circuit.png", png_bytes)
    return buf.getvalue()


def test_pdf_digital_multiple_scanned_and_docx_diagrams(tmp_path: Path) -> None:
    reset_vision_availability_cache()
    settings = _make_ocr_settings(tmp_path)
    calls: list[str] = []
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw_t,
    ):
        teacher = log_in_teacher(raw_t)
        student.app.state.diagram_jobs.http_fn = _mock_ollama(_sample_ohms_vision(), calls=calls)

        # 1. PDF with digitally embedded diagram (Ohm's Law visual)
        up = teacher.post(
            "/api/teacher/chapters",
            data={"subject": "Physics", "title": "Ohm Law Visual"},
            files={"pdf": ("ohms.pdf", OHMS_VISUAL_PDF.read_bytes(), "application/pdf")},
        )
        assert up.status_code == 201
        cid = up.json()["id"]

        pages = student.get(f"/api/chapters/{cid}/pages").json()
        assert pages[0]["kind"] == "pdf"
        crop_res = student.get(f"/api/chapters/{cid}/diagrams/p1-d1/crop.png")
        assert crop_res.status_code == 200
        assert crop_res.content.startswith(b"\x89PNG")

        jobs = student.post(f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1}).json()
        assert len(jobs) == 1
        done = _wait_diag_job(student, cid, jobs[0]["job_id"])
        assert done["status"] == "complete"
        assert done["diagram"]["model_id"] == "qwen3-vl:2b"
        assert done["diagram"]["ocr"]["tokens"]

        # 2. Scanned PDF with image-only diagram (no selectable text)
        scan_up = student.post(
            "/api/student/documents",
            files={"file": ("scan.pdf", SCANNED_PDF.read_bytes(), "application/pdf")},
            data={"language": "eng"},
        )
        scan_cid = _wait_upload(student, scan_up.json()["job_id"])["chapter_id"]
        scan_jobs = student.post(
            f"/api/chapters/{scan_cid}/diagrams/analyze", json={"page": 1, "preload_next": False}
        ).json()
        assert len(scan_jobs) >= 1
        scan_done = _wait_diag_job(student, scan_cid, scan_jobs[0]["job_id"])
        assert scan_done["status"] in {"complete", "partial"}
        assert scan_done["diagram"]["detection_method"] == "opencv-scanned-region"

        # 3. DOCX with embedded diagram + table + heading
        docx_bytes = _make_docx_with_diagram(crop_res.content)
        docx_up = student.post(
            "/api/student/documents",
            files={"file": ("lesson.docx", docx_bytes)},
            data={"language": "eng"},
        )
        docx_cid = _wait_upload(student, docx_up.json()["job_id"])["chapter_id"]
        docx_pages = student.get(f"/api/chapters/{docx_cid}/pages").json()
        assert docx_pages[0]["kind"] == "docx"
        assert docx_pages[0]["section_label"] == "1. Circuit Analysis"
        assert docx_pages[0]["tables"]
        assert docx_pages[0]["diagrams"][0]["source_type"] == "docx"
        assert (
            student.get(
                f"/api/chapters/{docx_cid}/diagrams/{docx_pages[0]['diagrams'][0]['id']}/crop.png"
            ).status_code
            == 200
        )

        # 4. Multiple diagrams on one page
        multi_up = teacher.post(
            "/api/teacher/chapters",
            data={"subject": "Physics", "title": "Two Diagrams"},
            files={"pdf": ("multi.pdf", _make_multi_diagram_pdf(), "application/pdf")},
        )
        multi_cid = multi_up.json()["id"]
        multi_jobs = student.post(
            f"/api/chapters/{multi_cid}/diagrams/analyze", json={"page": 1, "preload_next": False}
        ).json()
        assert len(multi_jobs) == 2
        assert len({j["diagram_id"] for j in multi_jobs}) == 2
        assert len({j["crop_hash"] for j in multi_jobs}) == 2


def test_ambiguous_crossing_missing_labels_and_failure_isolation(tmp_path: Path) -> None:
    reset_vision_availability_cache()
    settings = _make_ocr_settings(tmp_path)
    crossing_vision = {
        "diagram_type": "circuit",
        "visible_title": "Crossing wires circuit",
        "visible_labels": ["12V", "R1", "L1", "R2"],
        "purpose": "Circuit with crossing paths.",
        "how_it_works": "Branches meet around the center.",
        "components": [
            {
                "name": "12V Source",
                "kind": "battery",
                "label_short": "12V",
                "x_pct": 21,
                "y_pct": 26,
                "role": "Source",
                "uncertain": False,
            },
            {
                "name": "Resistor R1",
                "kind": "resistor",
                "label_short": "R1",
                "x_pct": 46,
                "y_pct": 15,
                "role": "Top resistor",
                "uncertain": False,
            },
            {
                "name": "Resistor R2",
                "kind": "resistor",
                "label_short": "R2",
                "x_pct": 46,
                "y_pct": 49,
                "role": "Bottom resistor",
                "uncertain": False,
            },
        ],
        "relationships": [
            {
                "source": "Resistor R1",
                "target": "Resistor R2",
                "relation": "wire",
                "description": "Vertical line crossing horizontal path.",
                "uncertain": False,
            }
        ],
        "uncertainties": ["Unmarked crossing intersection in center."],
        "missing_or_unreadable": [],
    }
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw_t,
    ):
        teacher = log_in_teacher(raw_t)
        mgr = student.app.state.diagram_jobs
        mgr.http_fn = _mock_ollama(crossing_vision)

        # 6. Ambiguous / crossing wires must remain uncertain, not visually_verified.
        up = teacher.post(
            "/api/teacher/chapters",
            data={"subject": "Physics", "title": "Crossing"},
            files={"pdf": ("cross.pdf", CROSSING_PDF.read_bytes(), "application/pdf")},
        )
        cid = up.json()["id"]
        jobs = student.post(f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1}).json()
        done = _wait_diag_job(student, cid, jobs[0]["job_id"])
        diag = done["diagram"]
        assert diag["needs_review"] is True
        assert any("crossing" in u.lower() for u in diag["uncertainties"])
        assert all(e["verification_status"] != "visually_verified" for e in diag["edges"])

        # 5. Missing/unreadable labels
        blank_pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 220, 160), False)
        blank_pix.set_rect(blank_pix.irect, (245, 245, 245))
        blank_doc = pymupdf.open()
        bp = blank_doc.new_page()
        s = bp.new_shape()
        s.draw_rect(pymupdf.Rect(100, 100, 260, 220))
        s.finish(color=(0, 0, 0), width=2)
        s.commit()
        blank_pdf = blank_doc.tobytes()
        blank_doc.close()

        mgr.http_fn = _mock_ollama(
            {
                "diagram_type": "other",
                "visible_title": None,
                "visible_labels": [],
                "components": [],
                "relationships": [],
                "purpose": "Unlabeled box shape.",
                "how_it_works": "No labels visible.",
                "uncertainties": ["No readable component labels present."],
                "missing_or_unreadable": ["All labels missing"],
            }
        )
        blank_up = teacher.post(
            "/api/teacher/chapters",
            data={"subject": "Science", "title": "Unlabeled"},
            files={"pdf": ("blank.pdf", blank_pdf, "application/pdf")},
        )
        b_cid = blank_up.json()["id"]
        b_jobs = student.post(f"/api/chapters/{b_cid}/diagrams/analyze", json={"page": 1}).json()
        b_done = _wait_diag_job(student, b_cid, b_jobs[0]["job_id"])
        assert b_done["status"] in {"needs_review", "partial", "complete"}
        assert b_done["diagram"]["missing_info"]

        # 7 & 17. Ollama unavailable does not break chapter loading or invent nodes.
        def unreachable_http(
            _b: str, _m: str, _p: str, _pl: dict | None, _t: float
        ) -> tuple[int, dict]:
            raise urllib.error.URLError("connection refused")

        mgr.http_fn = unreachable_http
        reset_vision_availability_cache()
        health = student.get("/api/diagrams/health").json()
        assert health["runtime_available"] is False

        fail_jobs = student.post(
            f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1, "force": True}
        ).json()
        fail_done = _wait_diag_job(student, cid, fail_jobs[0]["job_id"])
        assert fail_done["status"] == "model_unavailable"
        assert fail_done["diagram"]["edges"] == []
        # Chapter and pages still load cleanly!
        assert student.get(f"/api/chapters/{cid}").status_code == 200
        assert student.get(f"/api/chapters/{cid}/pages").status_code == 200

        # 8. Selected model not installed
        def wrong_model_http(
            _b: str, _m: str, path: str, _pl: dict | None, _t: float
        ) -> tuple[int, dict]:
            if path.endswith("/api/tags"):
                return 200, {"models": [{"name": "other-text-only:1b"}]}
            raise AssertionError("Should not invoke /api/chat when model is missing")

        mgr.http_fn = wrong_model_http
        m_health = student.get("/api/diagrams/health").json()
        assert m_health["runtime_available"] is True
        assert m_health["model_available"] is False
        m_jobs = student.post(
            f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1, "force": True}
        ).json()
        m_done = _wait_diag_job(student, cid, m_jobs[0]["job_id"])
        assert m_done["status"] == "model_unavailable"
        assert "qwen3-vl:2b" in (m_done["error_message"] or "")

        # 9. Invalid model JSON output recovers safely
        def bad_json_http(
            _b: str, _m: str, path: str, _pl: dict | None, _t: float
        ) -> tuple[int, dict]:
            if path.endswith("/api/tags"):
                return 200, {"models": [{"name": "qwen3-vl:2b"}]}
            return 200, {"message": {"content": "{not json!!"}, "done_reason": "stop"}

        mgr.http_fn = bad_json_http
        j_jobs = student.post(
            f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1, "force": True}
        ).json()
        j_done = _wait_diag_job(student, cid, j_jobs[0]["job_id"])
        assert j_done["status"] in {"partial", "failed"}
        assert j_done["error_code"] == "invalid_model_json"

        # 10 & 16. Timeout recovers safely and Student can Retry successfully
        def timeout_http(
            _b: str, _m: str, path: str, _pl: dict | None, _t: float
        ) -> tuple[int, dict]:
            if path.endswith("/api/tags"):
                return 200, {"models": [{"name": "qwen3-vl:2b"}]}
            raise TimeoutError("timed out")

        mgr.http_fn = timeout_http
        t_jobs = student.post(
            f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1, "force": True}
        ).json()
        t_done = _wait_diag_job(student, cid, t_jobs[0]["job_id"])
        assert t_done["error_code"] == "vision_timeout"

        mgr.http_fn = _mock_ollama(crossing_vision)
        retry_jobs = student.post(
            f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1, "force": True}
        ).json()
        retry_done = _wait_diag_job(student, cid, retry_jobs[0]["job_id"])
        assert retry_done["status"] == "complete"

        # 11. Failed OCR isolates cleanly while vision still yields partial analysis
        def broken_ocr(_png: bytes, _l: str, _d: int, _to: float) -> str:
            raise OcrExecutionError("tesseract segfault")

        mgr.ocr_runner = broken_ocr
        o_jobs = student.post(
            f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1, "force": True}
        ).json()
        o_done = _wait_diag_job(student, cid, o_jobs[0]["job_id"])
        assert o_done["status"] == "partial"
        assert o_done["diagram"]["ocr"]["status"] == "failed"

        # And when OCR is unavailable + vision unavailable -> ocr_unavailable status
        mgr.ocr_runner = lambda *_a: (_ for _ in ()).throw(OcrToolUnavailableError("missing"))
        mgr.http_fn = unreachable_http
        u_jobs = student.post(
            f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1, "force": True}
        ).json()
        u_done = _wait_diag_job(student, cid, u_jobs[0]["job_id"])
        assert u_done["status"] in {"model_unavailable", "ocr_unavailable"}


def test_dedup_caching_crop_invalidation_and_no_production_fixture_leak(tmp_path: Path) -> None:
    reset_vision_availability_cache()
    # 20. Production settings never leak fixture data even when text-only ohms-law PDF matches SHA.
    prod_settings = _make_ocr_settings(tmp_path, app_env="production")
    with (
        TestClient(create_student_app(prod_settings)) as student,
        TestClient(create_teacher_app(prod_settings)) as raw_t,
    ):
        teacher = log_in_teacher(raw_t)
        up = teacher.post(
            "/api/teacher/chapters",
            data={"subject": "Physics", "title": "Ohm Text"},
            files={"pdf": ("ohms-law.pdf", TEXT_ONLY_OHMS_PDF.read_bytes(), "application/pdf")},
        )
        cid = up.json()["id"]
        diags = student.get(f"/api/chapters/{cid}/diagrams").json()
        assert diags["extractor"]["simulated"] is False
        assert diags["diagrams"] == []

    # 12, 13, 14. Duplicate requests, cached reuse, and crop-change invalidation.
    dev_settings = _make_ocr_settings(tmp_path / "dev")
    chat_calls: list[str] = []
    with (
        TestClient(create_student_app(dev_settings)) as student,
        TestClient(create_teacher_app(dev_settings)) as raw_t,
    ):
        teacher = log_in_teacher(raw_t)
        mgr = student.app.state.diagram_jobs
        mgr.http_fn = _mock_ollama(_sample_ohms_vision(), calls=chat_calls, delay_s=0.35)

        up = teacher.post(
            "/api/teacher/chapters",
            data={"subject": "Physics", "title": "Cache Test"},
            files={"pdf": ("ohms.pdf", OHMS_VISUAL_PDF.read_bytes(), "application/pdf")},
        )
        cid = up.json()["id"]

        # 12. Duplicate concurrent requests share the same job_id and invoke /api/chat once.
        j1 = student.post(f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1}).json()[0]
        j2 = student.post(f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1}).json()[0]
        assert j1["job_id"] == j2["job_id"]
        done1 = _wait_diag_job(student, cid, j1["job_id"])
        assert done1["status"] == "complete"
        assert done1["cached"] is False
        assert len(chat_calls) == 1

        # 13. Cached result reuse avoids invoking Ollama again.
        mgr.http_fn = _mock_ollama(_sample_ohms_vision(), calls=chat_calls, delay_s=0.0)
        j3 = student.post(f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1}).json()[0]
        assert j3["cached"] is True
        assert j3["status"] == "complete"
        assert len(chat_calls) == 1

        # 14. Changed crop invalidates cache and runs fresh vision inference.
        repo = student.app.state.repo
        _, doc_sha = repo.pdf_fingerprint(cid)
        pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 220, 160), False)
        pix.set_rect(pix.irect, (250, 250, 250))
        new_png = bytes(pix.tobytes("png"))
        new_hash = hashlib.sha256(new_png).hexdigest()
        (mgr.crops_dir() / f"{new_hash}.png").write_bytes(new_png)
        repo.save_diagram_crop(
            doc_sha256=doc_sha,
            diagram_id="p1-d1",
            page=1,
            source_type="pdf",
            section_label="Updated crop",
            bbox=None,
            detection_method="pymupdf-vector-cluster",
            detection_confidence=0.95,
            crop_hash=new_hash,
            crop_stored_name=f"{new_hash}.png",
            vector_summary_json=None,
        )
        j4 = student.post(f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1}).json()[0]
        assert j4["cached"] is False
        done4 = _wait_diag_job(student, cid, j4["job_id"])
        assert done4["status"] == "complete"
        assert len(chat_calls) == 2


def test_live_local_qwen3_vl_real_extracted_diagram(tmp_path: Path) -> None:
    """Real end-to-end live inference against local Ollama qwen3-vl:2b (no mocks)."""
    reset_vision_availability_cache()
    live_check = check_local_vision_runtime(
        "http://127.0.0.1:11434", "qwen3-vl:2b", use_cache=False
    )
    if not (live_check.runtime_available and live_check.model_available):
        pytest.skip("Local Ollama qwen3-vl:2b not available on this host")

    settings = _make_ocr_settings(tmp_path)
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw_t,
    ):
        teacher = log_in_teacher(raw_t)
        up = teacher.post(
            "/api/teacher/chapters",
            data={"subject": "Physics", "title": "Live Qwen3-VL Test"},
            files={"pdf": ("ohms.pdf", OHMS_VISUAL_PDF.read_bytes(), "application/pdf")},
        )
        assert up.status_code == 201
        cid = up.json()["id"]

        enqueued = student.post(
            f"/api/chapters/{cid}/diagrams/analyze", json={"page": 1, "preload_next": False}
        ).json()
        assert len(enqueued) == 1
        done = _wait_diag_job(student, cid, enqueued[0]["job_id"])
        assert done["status"] == "complete", done
        diag = done["diagram"]
        assert diag["model_id"] == "qwen3-vl:2b"
        assert diag["origin"] == "local-vision"
        assert len(diag["nodes"]) >= 2
        assert diag["ocr"] is not None
        assert diag["explanation"]["narrative"]

        # Verify DB persistence via chapter diagrams endpoint
        served = student.get(f"/api/chapters/{cid}/diagrams").json()
        assert served["extractor"]["simulated"] is False
        assert served["diagrams"][0]["id"] == "p1-d1"
        assert served["diagrams"][0]["model_id"] == "qwen3-vl:2b"


def test_optional_opensource_online_vlm_fallback_when_enabled(tmp_path: Path) -> None:
    """When DIAGRAM_ONLINE_ENABLED=True and local fails/unavailable, uses open-source VLM API."""
    from saha_server.diagram_config import DiagramVisionSettings
    from saha_server.providers.diagram import analyze_diagram_image

    reset_vision_availability_cache()
    settings = _make_ocr_settings(tmp_path)
    vs_on = DiagramVisionSettings(
        _env_file=None,
        diagram_online_enabled=True,
        diagram_online_base_url="https://router.huggingface.co/v1",
        diagram_online_model="Qwen/Qwen2.5-VL-7B-Instruct",
    )
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 220, 140), False)
    pix.set_rect(pix.irect, (240, 240, 240))
    crop = bytes(pix.tobytes("png"))

    def fallback_http(
        base: str, _method: str, path: str, payload: dict | None, _timeout: float
    ) -> tuple[int, dict]:
        if path.endswith("/api/tags"):
            raise urllib.error.URLError("local ollama offline")
        if base == "https://router.huggingface.co/v1" and path == "/chat/completions":
            assert payload is not None
            return 200, {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "diagram_type": "circuit",
                                    "visible_title": "Series circuit",
                                    "visible_labels": ["6V", "R1"],
                                    "components": [
                                        {
                                            "name": "Battery 6V",
                                            "kind": "battery",
                                            "label_short": "6V",
                                            "x_pct": 20,
                                            "y_pct": 50,
                                            "role": "Supply",
                                            "uncertain": False,
                                        }
                                    ],
                                    "relationships": [],
                                    "purpose": "Basic loop",
                                    "how_it_works": "Supplies power.",
                                    "uncertainties": [],
                                    "missing_or_unreadable": [],
                                }
                            )
                        }
                    }
                ]
            }
        raise AssertionError(f"Unexpected endpoint {base}{path}")

    res = analyze_diagram_image(
        crop,
        diagram_id="opt-1",
        title="Online Fallback",
        page=1,
        settings=settings,
        vision_settings=vs_on,
        http_fn=fallback_http,
    )
    assert res.status == "complete"
    assert res.model_id == "online:Qwen/Qwen2.5-VL-7B-Instruct"
    assert res.nodes[0].label == "Battery 6V"


def test_explicit_opensource_cloud_opt_in_job_and_missing_token_honesty(tmp_path: Path) -> None:
    reset_vision_availability_cache()
    with TestClient(create_student_app(_make_ocr_settings(tmp_path))) as student:
        up = student.post(
            "/api/student/documents",
            files={"file": ("ohms.pdf", OHMS_VISUAL_PDF.read_bytes(), "application/pdf")},
            data={"language": "eng"},
        )
        assert up.status_code == 202
        cid = _wait_upload(student, up.json()["job_id"])["chapter_id"]
        mgr = student.app.state.diagram_jobs

        # 1. Explicit cloud opt-in without session token or server key reports honest requirement.
        jobs_no_key = student.post(
            f"/api/chapters/{cid}/diagrams/analyze",
            json={"page": 1, "force": True, "use_opensource_cloud": True},
        ).json()
        done_no_key = _wait_diag_job(student, cid, jobs_no_key[0]["job_id"])
        assert done_no_key["status"] == "model_unavailable"
        assert done_no_key["error_code"] == "cloud_token_required"

        # 2. Explicit cloud opt-in with mock OpenAI-compatible open-source VLM succeeds cleanly.
        def cloud_http(
            base: str, _method: str, path: str, payload: dict | None, _timeout: float
        ) -> tuple[int, dict]:
            if base == "https://openrouter.ai/api/v1" and path == "/chat/completions":
                assert payload is not None
                assert payload["model"] == "qwen/qwen2.5-vl-32b-instruct:free"
                return 200, {
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "diagram_type": "circuit",
                                        "visible_title": "Cloud Loop Structure",
                                        "visible_labels": ["6 V", "R1"],
                                        "components": [
                                            {
                                                "name": "Battery 6 V",
                                                "kind": "battery",
                                                "label_short": "6 V",
                                                "x_pct": 25,
                                                "y_pct": 50,
                                                "role": "Source",
                                                "uncertain": False,
                                            },
                                            {
                                                "name": "Resistor R1",
                                                "kind": "resistor",
                                                "label_short": "R1",
                                                "x_pct": 75,
                                                "y_pct": 50,
                                                "role": "Load",
                                                "uncertain": False,
                                            },
                                        ],
                                        "relationships": [
                                            {
                                                "source": "Battery 6 V",
                                                "target": "Resistor R1",
                                                "relation": "wire",
                                                "direction": "forward",
                                                "description": "Supplies current",
                                                "uncertain": False,
                                            }
                                        ],
                                        "purpose": "Simple circuit structure",
                                        "how_it_works": "Current flows through R1.",
                                        "uncertainties": [],
                                        "missing_or_unreadable": [],
                                    }
                                )
                            }
                        }
                    ]
                }
            return 200, {"models": []}

        mgr.http_fn = cloud_http
        jobs_ok = student.post(
            f"/api/chapters/{cid}/diagrams/analyze",
            headers={"X-Diagram-Cloud-Key": "session-free-token"},
            json={
                "page": 1,
                "force": True,
                "use_opensource_cloud": True,
                "cloud_base_url": "https://openrouter.ai/api/v1",
                "cloud_model": "qwen/qwen2.5-vl-32b-instruct:free",
            },
        ).json()
        done_ok = _wait_diag_job(student, cid, jobs_ok[0]["job_id"])
        assert done_ok["status"] == "complete"
        assert done_ok["diagram"]["model_id"] == "online:qwen/qwen2.5-vl-32b-instruct:free"
        assert len(done_ok["diagram"]["nodes"]) == 2
