"""Integration and privacy tests for the free OpenRouter cloud diagram pipeline (§23-§24)."""

from __future__ import annotations

import hashlib
import json
import time
import urllib.error
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from saha_server.app import create_student_app, create_teacher_app
from saha_server.config import REPO_ROOT, Settings
from saha_server.diagram_config import DiagramVisionSettings
from saha_server.diagram_pipeline.cloud_openrouter import (
    DEFAULT_OPENROUTER_LICENSE,
    DEFAULT_OPENROUTER_MODEL,
    analyze_diagram_openrouter_sync,
    check_openrouter_health_sync,
    is_strictly_free_model,
    reset_openrouter_health_cache,
)
from tests.conftest import log_in_teacher

OHMS_VISUAL_PDF = REPO_ROOT / "fixtures" / "diagrams" / "evaluation" / "ohms_law_visual.pdf"
TEST_DUMMY_KEY = "test-placeholder-token-for-unit-suite"


def _make_settings(tmp_path: Path) -> Settings:
    return Settings(
        app_env="development",
        data_dir=tmp_path / "data",
        speech="scripted",
        tutor="cached",
        diagram="ocr",
        auto_analyze_diagrams=False,
        _env_file=None,
    )


def _vision_settings(
    *,
    api_key: str | None = TEST_DUMMY_KEY,
    model: str = DEFAULT_OPENROUTER_MODEL,
    cache_dir: Path | None = None,
) -> DiagramVisionSettings:
    return DiagramVisionSettings(
        diagram_vision_enabled=True,
        diagram_crop_cache_dir=cache_dir,
        openrouter_api_key=SecretStr(api_key) if api_key else None,
        openrouter_diagram_model=model,
        openrouter_diagram_license=DEFAULT_OPENROUTER_LICENSE,
        openrouter_timeout_seconds=15.0,
    )


def _wait_upload(client: TestClient, job_id: str) -> dict[str, Any]:
    for _ in range(200):
        res = client.get(f"/api/student/documents/jobs/{job_id}").json()
        if res["status"] in {"done", "error"}:
            return res
        time.sleep(0.03)
    raise AssertionError("Upload job timed out")


def _wait_job(client: TestClient, chapter_id: int, job_id: str) -> dict[str, Any]:
    for _ in range(300):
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
        time.sleep(0.03)
    raise AssertionError("Diagram analysis job timed out")


def _free_models_catalog(model_id: str = DEFAULT_OPENROUTER_MODEL) -> dict[str, Any]:
    return {
        "data": [
            {
                "id": model_id,
                "name": "NVIDIA: Nemotron 3.5 Super VL (free)",
                "pricing": {"prompt": "0", "completion": "0"},
                "architecture": {"input_modalities": ["text", "image"]},
            }
        ]
    }


def _valid_cloud_json() -> dict[str, Any]:
    return {
        "diagram_type": "electrical_circuit",
        "title": "Ohm's Law Circuit",
        "overview": (
            "A simple series circuit with a 6 V battery, ammeter, 10 ohm resistor R1, "
            "and parallel voltmeter."
        ),
        "visible_labels": ["6 V", "R1", "10 Ohm", "A", "V"],
        "components": [
            {
                "id": "c1",
                "name": "Battery",
                "kind": "power_source",
                "label": "6 V",
                "x_pct": 20,
                "y_pct": 50,
                "role": "Supplies voltage to the circuit",
                "evidence": "Battery symbol labeled 6 V",
                "confidence": 0.96,
            },
            {
                "id": "c2",
                "name": "Resistor R1",
                "kind": "resistor",
                "label": "10 Ohm",
                "x_pct": 70,
                "y_pct": 50,
                "role": "Limits current in the loop",
                "evidence": "Zigzag resistor labeled R1 10 Ohm",
                "confidence": 0.94,
            },
        ],
        "relationships": [
            {
                "from": "c1",
                "to": "c2",
                "type": "wire_connection",
                "direction": "forward",
                "explanation": "Wire trace leads from the battery terminal toward resistor R1.",
                "evidence": "Continuous wire line in crop",
                "confidence": 0.9,
            }
        ],
        "working_explanation": [
            "The 6 V battery establishes potential difference across the loop.",
            "Current flows through resistor R1 (10 ohms) limiting flow to 0.6 A.",
        ],
        "important_observations": [
            "R1 is marked 10 Ohm.",
            "Ammeter measures series current; voltmeter spans R1.",
        ],
        "uncertainties": ["Exact internal switch resistance is not shown."],
        "missing_or_unreadable": [],
    }


def test_strictly_free_policy_and_health_states() -> None:
    reset_openrouter_health_cache()

    # Paid / non-free models are always rejected cleanly.
    assert not is_strictly_free_model("openai/gpt-4o")
    assert not is_strictly_free_model(
        "nvidia/nemotron-3.5-super-vl:free",
        {
            "pricing": {"prompt": "0.0001", "completion": "0.0002"},
            "architecture": {"input_modalities": ["text", "image"]},
        },
    )
    assert is_strictly_free_model(
        DEFAULT_OPENROUTER_MODEL,
        _free_models_catalog()["data"][0],
    )

    # Not configured state when key missing.
    unconf = check_openrouter_health_sync(_vision_settings(api_key=None))
    assert unconf.status == "not_configured"
    assert not unconf.ready
    assert unconf.admin_instructions
    assert "OPENROUTER_API_KEY" in unconf.admin_instructions

    # Paid model blocked even when key present.
    paid = check_openrouter_health_sync(_vision_settings(model="openai/gpt-4o"))
    assert paid.status == "model_unavailable"
    assert not paid.ready

    # Internet unavailable -> clear status.
    def _offline(*_args: Any) -> tuple[int, dict[str, str], dict[str, Any]]:
        raise urllib.error.URLError("offline")

    offline = check_openrouter_health_sync(_vision_settings(), openrouter_http_fn=_offline)
    assert offline.status == "internet_unavailable"
    assert not offline.ready

    # Model missing from catalog -> model_unavailable.
    def _no_model(
        _base: str, _m: str, path: str, *_args: Any
    ) -> tuple[int, dict[str, str], dict[str, Any]]:
        if path == "/models":
            return 200, {}, {"data": []}
        return 200, {}, {}

    missing = check_openrouter_health_sync(_vision_settings(), openrouter_http_fn=_no_model)
    assert missing.status == "model_unavailable"
    assert not missing.ready

    # Rate limit -> rate_limited with headers preserved.
    def _rate_limited(*_args: Any) -> tuple[int, dict[str, str], dict[str, Any]]:
        return 429, {"x-ratelimit-remaining": "0", "retry-after": "30"}, {}

    rl = check_openrouter_health_sync(_vision_settings(), openrouter_http_fn=_rate_limited)
    assert rl.status == "rate_limited"
    assert not rl.ready
    assert rl.rate_limit_remaining == "0"

    # Auth failed -> auth_failed without exposing secret.
    def _bad_key(*_args: Any) -> tuple[int, dict[str, str], dict[str, Any]]:
        return 401, {}, {"error": {"message": "Invalid key"}}

    bad = check_openrouter_health_sync(_vision_settings(), openrouter_http_fn=_bad_key)
    assert bad.status == "auth_failed"
    assert TEST_DUMMY_KEY not in bad.model_dump_json()

    # Healthy free model ready!
    def _ready(
        _base: str, _m: str, path: str, *_args: Any
    ) -> tuple[int, dict[str, str], dict[str, Any]]:
        if path == "/models":
            return 200, {"x-ratelimit-remaining": "19"}, _free_models_catalog()
        return 200, {}, {"data": {"is_free_tier": True}}

    ok = check_openrouter_health_sync(_vision_settings(), openrouter_http_fn=_ready)
    assert ok.status == "ready"
    assert ok.ready is True
    assert ok.model_id == DEFAULT_OPENROUTER_MODEL
    assert ok.model_license == DEFAULT_OPENROUTER_LICENSE
    assert ok.usage_note == "Free tier, rate limited"
    assert TEST_DUMMY_KEY not in ok.model_dump_json()


def test_privacy_crop_only_consent_cache_and_ask_e2e(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    reset_openrouter_health_cache()
    settings = _make_settings(tmp_path)
    sent_payloads: list[dict[str, Any]] = []
    chat_calls: list[str] = []

    def _mock_openrouter(
        _base: str,
        method: str,
        path: str,
        payload: dict[str, Any] | None,
        api_key: str,
        _timeout: float,
    ) -> tuple[int, dict[str, str], dict[str, Any]]:
        assert api_key == TEST_DUMMY_KEY
        if path == "/models":
            return 200, {"x-ratelimit-remaining": "18"}, _free_models_catalog()
        if path in {"/key", "/auth/key"}:
            return 200, {}, {"data": {"is_free_tier": True}}
        assert method == "POST"
        assert path == "/chat/completions"
        assert payload is not None
        assert payload["model"] == DEFAULT_OPENROUTER_MODEL  # Never paid fallback!
        chat_calls.append(payload["model"])
        sent_payloads.append(payload)

        msgs = payload["messages"]
        last_user = msgs[-1]["content"]
        text_part = " ".join(
            part["text"]
            for part in last_user
            if isinstance(part, dict) and part.get("type") == "text"
        )
        if "Student question:" in text_part:
            return (
                200,
                {"x-ratelimit-remaining": "17"},
                {
                    "choices": [
                        {
                            "message": {
                                "content": (
                                    "The 6 V battery connects in series with resistor R1 (10 Ohm) "
                                    "to drive 0.6 A."
                                ),
                            }
                        }
                    ]
                },
            )
        return (
            200,
            {"x-ratelimit-remaining": "17"},
            {"choices": [{"message": {"content": json.dumps(_valid_cloud_json())}}]},
        )

    with (
        TestClient(create_teacher_app(settings)) as t_client,
        TestClient(create_student_app(settings)) as s_client,
    ):
        log_in_teacher(t_client)
        s_client.app.state.diagram_jobs.vision_settings = _vision_settings(
            cache_dir=settings.data_dir / "diagram_crops"
        )
        s_client.app.state.diagram_jobs.openrouter_http_fn = _mock_openrouter

        # 1. Health endpoint reports Ready with zero secret exposure.
        h_res = s_client.get("/api/diagrams/cloud-health")
        assert h_res.status_code == 200
        h_body = h_res.json()
        assert h_body["status"] == "ready"
        assert h_body["model_id"] == DEFAULT_OPENROUTER_MODEL
        assert h_body["model_license"] == DEFAULT_OPENROUTER_LICENSE
        assert TEST_DUMMY_KEY not in h_res.text

        # 2. Upload chapter PDF containing real diagram.
        pdf_bytes = OHMS_VISUAL_PDF.read_bytes()
        up = s_client.post(
            "/api/student/documents",
            files={"file": ("ohms.pdf", pdf_bytes, "application/pdf")},
            data={"language": "auto"},
        )
        assert up.status_code == 202
        done = _wait_upload(s_client, up.json()["job_id"])
        assert done["status"] == "done"
        chapter_id = done["chapter_id"]

        pages = s_client.get(f"/api/chapters/{chapter_id}/pages")
        assert pages.status_code == 200
        diags = s_client.get(f"/api/chapters/{chapter_id}/diagrams").json()["diagrams"]
        assert len(diags) >= 1
        diag_id = diags[0]["id"]

        # 3. Consent enforcement: use_cloud=True without consent header -> HTTP 403!
        denied = s_client.post(
            f"/api/chapters/{chapter_id}/diagrams/analyze",
            json={"page": 1, "diagram_id": diag_id, "use_cloud": True},
        )
        assert denied.status_code == 403
        assert len(sent_payloads) == 0

        # 4. With explicit student consent -> runs OpenRouter cloud inference on cropped PNG only.
        enq = s_client.post(
            f"/api/chapters/{chapter_id}/diagrams/analyze",
            json={"page": 1, "diagram_id": diag_id, "use_cloud": True, "force": True},
            headers={"X-Cloud-Diagram-Consent": "granted"},
        )
        assert enq.status_code == 200
        jobs = enq.json()
        assert len(jobs) == 1
        final_job = _wait_job(s_client, chapter_id, jobs[0]["job_id"])
        assert final_job["status"] == "complete"
        res_diag = final_job["diagram"]
        assert res_diag["origin"] == "cloud-openrouter"
        assert res_diag["explanation"]["working_steps"]
        assert res_diag["explanation"]["important_observations"]
        assert len(res_diag["nodes"]) >= 2
        assert TEST_DUMMY_KEY not in json.dumps(final_job)

        # Privacy check: only PNG image data URI sent, never full PDF bytes or sensitive keys.
        assert len(sent_payloads) == 1
        user_content = sent_payloads[0]["messages"][-1]["content"]
        img_parts = [
            p for p in user_content if isinstance(p, dict) and p.get("type") == "image_url"
        ]
        assert len(img_parts) == 1
        data_url = img_parts[0]["image_url"]["url"]
        assert data_url.startswith("data:image/png;base64,")
        assert hashlib.sha256(pdf_bytes).hexdigest() not in json.dumps(sent_payloads[0])

        # 5. Subsequent cloud request without force reuses cache without calling OpenRouter again.
        cached_enq = s_client.post(
            f"/api/chapters/{chapter_id}/diagrams/analyze",
            json={"page": 1, "diagram_id": diag_id, "use_cloud": True, "force": False},
            headers={"X-Cloud-Diagram-Consent": "granted"},
        )
        assert cached_enq.status_code == 200
        cached_job = cached_enq.json()[0]
        assert cached_job["cached"] is True
        assert len(sent_payloads) == 1

        # 6. Ask about diagram requires consent when use_cloud=True and sends crop PNG cleanly.
        ask_denied = s_client.post(
            f"/api/chapters/{chapter_id}/diagrams/{diag_id}/ask",
            json={"question": "What does resistor R1 do?", "use_cloud": True},
        )
        assert ask_denied.status_code == 403

        ask_ok = s_client.post(
            f"/api/chapters/{chapter_id}/diagrams/{diag_id}/ask",
            json={"question": "What does resistor R1 do?", "use_cloud": True},
            headers={"X-Cloud-Diagram-Consent": "granted"},
        )
        assert ask_ok.status_code == 200
        ask_data = ask_ok.json()
        assert ask_data["origin"] == "cloud-free"
        assert "10 Ohm" in ask_data["answer"]
        assert ask_data["rate_limit_remaining"] == "17"

        # 7. Ensure changed diagram crop invalidates cache (cache key incorporates crop_hash).
        from saha_server.diagram_jobs import compute_cache_key

        k1 = compute_cache_key(
            doc_sha256="abc",
            page=1,
            crop_hash="cropA",
            pipeline_version="1",
            model_id=DEFAULT_OPENROUTER_MODEL,
        )
        k2 = compute_cache_key(
            doc_sha256="abc",
            page=1,
            crop_hash="cropB",
            pipeline_version="1",
            model_id=DEFAULT_OPENROUTER_MODEL,
        )
        assert k1 != k2

        # Never log secret token anywhere.
        assert TEST_DUMMY_KEY not in caplog.text


def test_cloud_error_isolation_malformed_429_timeout() -> None:
    crop_file = REPO_ROOT / "fixtures" / "diagrams" / "evaluation" / "ohms_crop.png"
    fallback_png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc`\x00\x00\x00"
        b"\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    dummy_png = crop_file.read_bytes() if crop_file.exists() else fallback_png

    # Malformed JSON -> recoverable invalid_json status.
    def _bad_json(*_args: Any) -> tuple[int, dict[str, str], dict[str, Any]]:
        return 200, {}, {"choices": [{"message": {"content": "not valid json {{{"}}]}

    res_bad = analyze_diagram_openrouter_sync(
        dummy_png,
        diagram_id="d1",
        page=1,
        vision_settings=_vision_settings(),
        openrouter_http_fn=_bad_json,
    )
    assert res_bad.status == "invalid_json"
    assert res_bad.error_code == "cloud_invalid_json"

    # Rate limit -> cloud_rate_limited without fallback to paid model.
    def _rate(*_args: Any) -> tuple[int, dict[str, str], dict[str, Any]]:
        return 429, {}, {"error": {"message": "Rate limit exceeded"}}

    res_rl = analyze_diagram_openrouter_sync(
        dummy_png,
        diagram_id="d1",
        page=1,
        vision_settings=_vision_settings(),
        openrouter_http_fn=_rate,
    )
    assert res_rl.status == "failed"
    assert res_rl.error_code == "cloud_rate_limited"

    # Timeout -> cloud_timeout.
    def _timeout(*_args: Any) -> tuple[int, dict[str, str], dict[str, Any]]:
        raise TimeoutError("timed out")

    res_to = analyze_diagram_openrouter_sync(
        dummy_png,
        diagram_id="d1",
        page=1,
        vision_settings=_vision_settings(),
        openrouter_http_fn=_timeout,
    )
    assert res_to.status == "timeout"
    assert res_to.error_code == "cloud_timeout"
