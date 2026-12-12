"""Independent free OpenRouter multimodal diagram provider adapter.

Strictly enforces free-tier open-weight vision inference
(default: nvidia/nemotron-3.5-super-vl:free, license OpenMDW-1.1). Never uses paid fallbacks,
OPENROUTER_API_KEY, and strips all full-document and student metadata before sending only the
selected cropped diagram and minimal context.
"""

from __future__ import annotations

import asyncio
import json
import logging
import ssl
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from typing import Any

from pydantic import ValidationError

from saha_server.diagram_config import DiagramVisionSettings
from saha_server.diagram_pipeline.vision import (
    _CODE_FENCE,
    HttpJsonFn,
    VisionAnalysisOutcome,
    VisionComponent,
    VisionDiagramPayload,
    VisionRelationship,
    _encode_image_for_vision,
)
from saha_server.repository import now_iso
from saha_server.schemas import (
    CloudDiagramHealth,
    Diagram,
    DiagramAskResponse,
    DiagramOcrResult,
)

log = logging.getLogger(__name__)

OPENROUTER_PROVIDER_NAME = "OpenRouter"
DEFAULT_OPENROUTER_MODEL = "nvidia/nemotron-3.5-super-vl:free"
DEFAULT_OPENROUTER_DISPLAY_NAME = "Nemotron 3.5 Super VL (free)"
DEFAULT_OPENROUTER_LICENSE = "OpenMDW-1.1"
DEFAULT_USAGE_NOTE = "Free tier, rate limited"

# Simple response tuple for OpenRouter GET/POST calls including sanitized headers.
OpenRouterHttpFn = Callable[
    [str, str, str, dict[str, Any] | None, str, float],
    tuple[int, dict[str, str], dict[str, Any]],
]

_HEALTH_CACHE_UNTIL = 0.0
_HEALTH_CACHE_KEY = ""
_HEALTH_CACHE_VAL: CloudDiagramHealth | None = None


def reset_openrouter_health_cache() -> None:
    global _HEALTH_CACHE_UNTIL, _HEALTH_CACHE_KEY, _HEALTH_CACHE_VAL
    _HEALTH_CACHE_UNTIL = 0.0
    _HEALTH_CACHE_KEY = ""
    _HEALTH_CACHE_VAL = None


def is_strictly_free_model(model_id: str, model_entry: dict[str, Any] | None = None) -> bool:
    """Enforce zero-cost free tier policy: never allow a paid model automatically."""
    cleaned = model_id.strip().lower()
    if not cleaned:
        return False
    if model_entry is not None:
        pricing = model_entry.get("pricing") or {}
        prompt_cost = str(pricing.get("prompt", "")).strip()
        comp_cost = str(pricing.get("completion", "")).strip()
        arch = model_entry.get("architecture") or {}
        in_mods = arch.get("input_modalities") or []
        modality = str(arch.get("modality") or "")
        supports_image = "image" in in_mods or "image" in modality
        if not supports_image:
            return False
        return prompt_cost in {"0", "0.0", "0.00"} and comp_cost in {"0", "0.0", "0.00"}
    return cleaned.endswith(":free")


def _http_openrouter(
    base_url: str,
    method: str,
    path: str,
    payload: dict[str, Any] | None,
    api_key: str,
    timeout_seconds: float,
) -> tuple[int, dict[str, str], dict[str, Any]]:
    url = base_url.rstrip("/") + "/" + path.lstrip("/")
    headers = {
        "Accept": "application/json",
        "HTTP-Referer": "https://saha.local",
        "X-Title": "SAHA Accessible Learning",
    }
    data_bytes: bytes | None = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data_bytes = json.dumps(payload).encode("utf-8")
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    req = urllib.request.Request(  # noqa: S310
        url,
        data=data_bytes,
        headers=headers,
        method=method,
    )
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=timeout_seconds, context=ctx) as resp:  # noqa: S310
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            raw = resp.read().decode("utf-8", errors="replace")
            body = json.loads(raw) if raw.strip() else {}
            return int(resp.status), resp_headers, body
    except urllib.error.HTTPError as err:
        resp_headers = {k.lower(): v for k, v in err.headers.items()} if err.headers else {}
        raw = err.read().decode("utf-8", errors="replace") if err.fp else ""
        try:
            body = json.loads(raw) if raw.strip() else {}
        except json.JSONDecodeError:
            body = {"error": {"message": raw[:200]}}
        return int(err.code), resp_headers, body


def _adapt_legacy_http(
    http_fn: HttpJsonFn,
) -> OpenRouterHttpFn:
    def _wrapped(
        base_url: str,
        method: str,
        path: str,
        payload: dict[str, Any] | None,
        _api_key: str,
        timeout_seconds: float,
    ) -> tuple[int, dict[str, str], dict[str, Any]]:
        code, body = http_fn(base_url, method, path, payload, timeout_seconds)
        return code, {}, body

    return _wrapped


def _rate_limits_from_headers(headers: dict[str, str]) -> tuple[str | None, str | None]:
    rem = headers.get("x-ratelimit-remaining") or headers.get("x-ratelimit-remaining-requests")
    reset = headers.get("x-ratelimit-reset") or headers.get("retry-after")
    return rem, reset


def check_openrouter_health_sync(
    vision_settings: DiagramVisionSettings,
    *,
    http_fn: HttpJsonFn | None = None,
    openrouter_http_fn: OpenRouterHttpFn | None = None,
    force_refresh: bool = False,
) -> CloudDiagramHealth:
    """Perform a lightweight privacy-free health check without sending student documents."""
    global _HEALTH_CACHE_UNTIL, _HEALTH_CACHE_KEY, _HEALTH_CACHE_VAL

    base_url = vision_settings.openrouter_base_url.strip().rstrip("/")
    model_id = vision_settings.openrouter_diagram_model.strip() or DEFAULT_OPENROUTER_MODEL
    model_license = vision_settings.openrouter_diagram_license.strip() or DEFAULT_OPENROUTER_LICENSE
    api_key = (
        vision_settings.openrouter_api_key.get_secret_value().strip()
        if vision_settings.openrouter_api_key is not None
        else ""
    )

    if not api_key and openrouter_http_fn is None and http_fn is None:
        return CloudDiagramHealth(
            status="not_configured",
            ready=False,
            provider=OPENROUTER_PROVIDER_NAME,
            model_id=model_id,
            model_name=DEFAULT_OPENROUTER_DISPLAY_NAME,
            model_license=model_license,
            usage_note=DEFAULT_USAGE_NOTE,
            message="Cloud diagram provider is not configured on the school server.",
            admin_instructions=(
                "Administrator setup: set OPENROUTER_API_KEY in apps/server/.env with a free-tier "
                "OpenRouter key and restart the server."
            ),
            checked_at=now_iso(),
        )

    if not is_strictly_free_model(model_id):
        return CloudDiagramHealth(
            status="model_unavailable",
            ready=False,
            provider=OPENROUTER_PROVIDER_NAME,
            model_id=model_id,
            model_name=model_id,
            model_license=model_license,
            usage_note=DEFAULT_USAGE_NOTE,
            message=(
                f"Configured model '{model_id}' is blocked because only free (:free) open "
                "models are permitted."
            ),
            checked_at=now_iso(),
        )

    cache_key = f"{base_url}|{model_id}|{bool(api_key)}"
    if (
        not force_refresh
        and openrouter_http_fn is None
        and http_fn is None
        and cache_key == _HEALTH_CACHE_KEY
        and _HEALTH_CACHE_VAL is not None
        and time.monotonic() < _HEALTH_CACHE_UNTIL
    ):
        return _HEALTH_CACHE_VAL

    caller = (
        openrouter_http_fn
        or (_adapt_legacy_http(http_fn) if http_fn is not None else None)
        or _http_openrouter
    )

    # 1. Verify OpenRouter model catalog & free/image-input compatibility (no student data sent).
    try:
        code_m, hdrs_m, data_m = caller(base_url, "GET", "/models", None, api_key, 4.5)
    except (urllib.error.URLError, OSError, TimeoutError):
        return CloudDiagramHealth(
            status="internet_unavailable",
            ready=False,
            provider=OPENROUTER_PROVIDER_NAME,
            model_id=model_id,
            model_name=DEFAULT_OPENROUTER_DISPLAY_NAME,
            model_license=model_license,
            usage_note=DEFAULT_USAGE_NOTE,
            message="Internet or OpenRouter service unreachable. Local mode works offline.",
            checked_at=now_iso(),
        )

    rem, reset = _rate_limits_from_headers(hdrs_m)
    if code_m == 429:
        return CloudDiagramHealth(
            status="rate_limited",
            ready=False,
            provider=OPENROUTER_PROVIDER_NAME,
            model_id=model_id,
            model_name=DEFAULT_OPENROUTER_DISPLAY_NAME,
            model_license=model_license,
            usage_note=DEFAULT_USAGE_NOTE,
            message="OpenRouter free-tier rate limit reached. Try again later or use Local mode.",
            rate_limit_remaining=rem,
            rate_limit_reset=reset,
            checked_at=now_iso(),
        )
    if code_m in {401, 403}:
        return CloudDiagramHealth(
            status="auth_failed",
            ready=False,
            provider=OPENROUTER_PROVIDER_NAME,
            model_id=model_id,
            model_name=DEFAULT_OPENROUTER_DISPLAY_NAME,
            model_license=model_license,
            usage_note=DEFAULT_USAGE_NOTE,
            message=(
                "OpenRouter authentication failed. Administrator must check OPENROUTER_API_KEY."
            ),
            checked_at=now_iso(),
        )
    if code_m >= 500:
        return CloudDiagramHealth(
            status="service_error",
            ready=False,
            provider=OPENROUTER_PROVIDER_NAME,
            model_id=model_id,
            model_name=DEFAULT_OPENROUTER_DISPLAY_NAME,
            model_license=model_license,
            usage_note=DEFAULT_USAGE_NOTE,
            message=f"OpenRouter returned HTTP {code_m}. Please use Local mode or retry shortly.",
            checked_at=now_iso(),
        )

    models_list = data_m.get("data") if isinstance(data_m, dict) else None
    matched_entry: dict[str, Any] | None = None
    if isinstance(models_list, list):
        for item in models_list:
            if isinstance(item, dict) and item.get("id") == model_id:
                matched_entry = item
                break
        if matched_entry is None:
            return CloudDiagramHealth(
                status="model_unavailable",
                ready=False,
                provider=OPENROUTER_PROVIDER_NAME,
                model_id=model_id,
                model_name=model_id,
                model_license=model_license,
                usage_note=DEFAULT_USAGE_NOTE,
                message=f"Free vision model '{model_id}' is currently unavailable on OpenRouter.",
                checked_at=now_iso(),
            )
        if not is_strictly_free_model(model_id, matched_entry):
            return CloudDiagramHealth(
                status="model_unavailable",
                ready=False,
                provider=OPENROUTER_PROVIDER_NAME,
                model_id=model_id,
                model_name=str(matched_entry.get("name") or model_id),
                model_license=model_license,
                usage_note=DEFAULT_USAGE_NOTE,
                message=f"Model '{model_id}' is blocked: not a zero-cost image-capable model.",
                checked_at=now_iso(),
            )

    # 2. Verify API key acceptance cleanly when /key endpoint is reachable.
    try:
        code_k, hdrs_k, _data_k = caller(base_url, "GET", "/key", None, api_key, 4.0)
        rem_k, reset_k = _rate_limits_from_headers(hdrs_k)
        rem = rem_k or rem
        reset = reset_k or reset
        if code_k in {401, 403}:
            return CloudDiagramHealth(
                status="auth_failed",
                ready=False,
                provider=OPENROUTER_PROVIDER_NAME,
                model_id=model_id,
                model_name=DEFAULT_OPENROUTER_DISPLAY_NAME,
                model_license=model_license,
                usage_note=DEFAULT_USAGE_NOTE,
                message="OpenRouter key rejected by provider. Check OPENROUTER_API_KEY.",
                checked_at=now_iso(),
            )
        if code_k == 429:
            return CloudDiagramHealth(
                status="rate_limited",
                ready=False,
                provider=OPENROUTER_PROVIDER_NAME,
                model_id=model_id,
                model_name=DEFAULT_OPENROUTER_DISPLAY_NAME,
                model_license=model_license,
                usage_note=DEFAULT_USAGE_NOTE,
                message="OpenRouter free quota limit reached.",
                rate_limit_remaining=rem,
                rate_limit_reset=reset,
                checked_at=now_iso(),
            )
    except (urllib.error.URLError, OSError, TimeoutError):
        pass

    display_name = (
        str(matched_entry.get("name")).replace("NVIDIA: ", "")
        if matched_entry and matched_entry.get("name")
        else DEFAULT_OPENROUTER_DISPLAY_NAME
    )
    healthy = CloudDiagramHealth(
        status="ready",
        ready=True,
        provider=OPENROUTER_PROVIDER_NAME,
        model_id=model_id,
        model_name=display_name,
        model_license=model_license,
        usage_note=DEFAULT_USAGE_NOTE,
        message="Ready",
        rate_limit_remaining=rem,
        rate_limit_reset=reset,
        checked_at=now_iso(),
    )
    if openrouter_http_fn is None and http_fn is None:
        _HEALTH_CACHE_KEY = cache_key
        _HEALTH_CACHE_VAL = healthy
        _HEALTH_CACHE_UNTIL = time.monotonic() + 60.0
    return healthy


def _normalize_cloud_json(raw: dict[str, Any]) -> VisionDiagramPayload:
    """Normalize structured OpenRouter JSON (supports both native and Part E §16 schemas)."""
    if (
        "overview" in raw
        or "working_explanation" in raw
        or any(isinstance(c, dict) and "from" in c for c in (raw.get("relationships") or []))
    ):
        comps_raw = raw.get("components") or []
        id_to_name: dict[str, str] = {}
        comps: list[VisionComponent] = []
        for idx, c in enumerate(comps_raw[:15]):
            if not isinstance(c, dict):
                continue
            cname = str(c.get("name") or c.get("label") or f"Component {idx + 1}")[:160]
            cid = str(c.get("id") or f"component_{idx + 1}")
            id_to_name[cid] = cname
            lbl = str(c.get("label") or c.get("label_short") or "")[:40]
            comps.append(
                VisionComponent(
                    name=cname,
                    kind=str(c.get("kind") or c.get("type") or "other")[:60],
                    label_short=lbl,
                    x_pct=float(c.get("x_pct", 20 + (idx % 3) * 28)),
                    y_pct=float(c.get("y_pct", 28 + (idx // 3) * 28)),
                    role=str(c.get("role") or c.get("evidence") or "")[:400],
                    uncertain=bool(c.get("uncertain", False))
                    or float(c.get("confidence", 1.0)) < 0.6,
                )
            )
        rels: list[VisionRelationship] = []
        for r in (raw.get("relationships") or [])[:16]:
            if not isinstance(r, dict):
                continue
            src_raw = str(r.get("from") or r.get("source") or "")
            dst_raw = str(r.get("to") or r.get("target") or "")
            if not src_raw or not dst_raw:
                continue
            rels.append(
                VisionRelationship(
                    source=id_to_name.get(src_raw, src_raw)[:160],
                    target=id_to_name.get(dst_raw, dst_raw)[:160],
                    relation=str(r.get("type") or r.get("relation") or "connected")[:120],
                    direction=str(r["direction"])[:40] if r.get("direction") else None,
                    description=str(r.get("explanation") or r.get("description") or "")[:400],
                    uncertain=bool(r.get("uncertain", False))
                    or float(r.get("confidence", 1.0)) < 0.6,
                )
            )
        steps = [str(s) for s in (raw.get("working_explanation") or []) if str(s).strip()]
        obs = [str(o) for o in (raw.get("important_observations") or []) if str(o).strip()]
        overview = str(raw.get("overview") or raw.get("purpose") or "").strip()
        how = str(raw.get("how_it_works") or (" ".join(steps) if steps else "")).strip()
        return VisionDiagramPayload(
            diagram_type=str(raw.get("diagram_type") or "other"),
            visible_title=raw.get("title") or raw.get("visible_title"),
            visible_labels=[str(v) for v in (raw.get("visible_labels") or [])],
            components=comps,
            relationships=rels,
            directional_flow=raw.get("directional_flow"),
            purpose=overview,
            how_it_works=how,
            working_explanation=steps,
            important_observations=obs,
            uncertainties=[str(u) for u in (raw.get("uncertainties") or [])],
            missing_or_unreadable=[str(m) for m in (raw.get("missing_or_unreadable") or [])],
        )
    return VisionDiagramPayload.model_validate(raw)


def analyze_diagram_openrouter_sync(
    crop_png: bytes,
    *,
    diagram_id: str,
    page: int,
    vision_settings: DiagramVisionSettings,
    caption: str | None = None,
    ocr_result: DiagramOcrResult | None = None,
    http_fn: HttpJsonFn | None = None,
    openrouter_http_fn: OpenRouterHttpFn | None = None,
) -> VisionAnalysisOutcome:
    """
    Send ONLY the cropped diagram PNG + minimal OCR/caption metadata (never full PDF/DOCX or
    student identifiers) to OpenRouter's free vision model. Zero paid fallbacks.
    """
    t0 = time.monotonic()
    base_url = vision_settings.openrouter_base_url.strip().rstrip("/")
    model_id = vision_settings.openrouter_diagram_model.strip() or DEFAULT_OPENROUTER_MODEL

    if not is_strictly_free_model(model_id):
        return VisionAnalysisOutcome(
            status="model_unavailable",
            model_id=f"openrouter:{model_id}",
            error_code="cloud_paid_blocked",
            error_message="Paid cloud models are blocked; only verified free models may run.",
        )

    api_key = (
        vision_settings.openrouter_api_key.get_secret_value().strip()
        if vision_settings.openrouter_api_key is not None
        else ""
    )
    if not api_key and openrouter_http_fn is None and http_fn is None:
        return VisionAnalysisOutcome(
            status="model_unavailable",
            model_id=f"openrouter:{model_id}",
            error_code="cloud_not_configured",
            error_message=(
                "Cloud diagram mode is not configured on this server (OPENROUTER_API_KEY missing). "
                "Switch back to Local analysis."
            ),
        )

    b64_img = _encode_image_for_vision(crop_png, vision_settings.diagram_max_crop_dim)
    ocr_tokens = (
        ", ".join(t.text for t in ocr_result.tokens[:35])
        if ocr_result and ocr_result.tokens
        else "none"
    )
    ctx_lines = [
        f"Diagram ID: {diagram_id}",
        f"Source page: {page}",
        f"OCR labels on crop: {ocr_tokens}",
    ]
    if caption:
        ctx_lines.append(f"Nearby diagram caption: {caption[:180]}")

    prompt = (
        "Analyze ONLY the attached diagram crop image and output valid structured JSON.\n"
        "Strict grounding rules:\n"
        "- Describe ONLY what is visibly present in the image or OCR labels below.\n"
        "- Never invent unreadable labels, connections, values, or components.\n"
        "- Return JSON keys:\n"
        '  "diagram_type": string (electrical_circuit, flowchart, block_diagram, process_diagram, '
        "chart, network, biological, technical, other),\n"
        '  "title": string,\n'
        '  "overview": string (simple student-friendly overview),\n'
        '  "visible_labels": string[],\n'
        '  "components": [{"id": str, "name": str, "kind": str, "label": str, "x_pct": 0..100, '
        '"y_pct": 0..100, "role": str, "evidence": str, "confidence": 0..1, '
        '"uncertain": bool}],\n'
        '  "relationships": [{"from": str, "to": str, "type": str, '
        '"direction": "forward"|"both"|"none", '
        '"explanation": str, "evidence": str, "confidence": 0..1, "uncertain": bool}],\n'
        '  "working_explanation": string[] (clear step-by-step sequence),\n'
        '  "important_observations": string[],\n'
        '  "uncertainties": string[],\n'
        '  "missing_or_unreadable": string[]\n\n' + "\n".join(ctx_lines)
    )

    payload: dict[str, Any] = {
        "model": model_id,
        "temperature": 0.1,
        "max_tokens": 2200,
        "messages": [
            {
                "role": "system",
                "content": (
                    "You are an evidence-first STEM diagram analyzer helping students. Return "
                    "strictly valid JSON without markdown fences. Never fabricate unseen "
                    "components or connections."
                ),
            },
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64_img}"}},
                ],
            },
        ],
    }

    caller = (
        openrouter_http_fn
        or (_adapt_legacy_http(http_fn) if http_fn is not None else None)
        or _http_openrouter
    )
    try:
        code, _hdrs, data = caller(
            base_url,
            "POST",
            "/chat/completions",
            payload,
            api_key,
            vision_settings.openrouter_timeout_seconds,
        )
    except TimeoutError:
        return VisionAnalysisOutcome(
            status="timeout",
            model_id=f"openrouter:{model_id}",
            error_code="cloud_timeout",
            error_message=(
                "OpenRouter cloud diagram request timed out. Retry or switch to Local mode."
            ),
            latency_ms=int((time.monotonic() - t0) * 1000),
        )
    except (urllib.error.URLError, OSError):
        return VisionAnalysisOutcome(
            status="failed",
            model_id=f"openrouter:{model_id}",
            error_code="internet_unavailable",
            error_message="Could not reach OpenRouter cloud service. Local analysis works offline.",
            latency_ms=int((time.monotonic() - t0) * 1000),
        )

    latency_ms = int((time.monotonic() - t0) * 1000)
    if code == 429:
        return VisionAnalysisOutcome(
            status="failed",
            model_id=f"openrouter:{model_id}",
            error_code="cloud_rate_limited",
            error_message=(
                "OpenRouter free-tier rate limit reached. Try again shortly or use Local analysis."
            ),
            latency_ms=latency_ms,
        )
    if code in {401, 403}:
        return VisionAnalysisOutcome(
            status="model_unavailable",
            model_id=f"openrouter:{model_id}",
            error_code="cloud_auth_failed",
            error_message=(
                "OpenRouter API key rejected. Administrator should check OPENROUTER_API_KEY."
            ),
            latency_ms=latency_ms,
        )
    if code >= 400:
        return VisionAnalysisOutcome(
            status="failed",
            model_id=f"openrouter:{model_id}",
            error_code=f"cloud_http_{code}",
            error_message=(
                f"OpenRouter service error (HTTP {code}). Use Local analysis or retry later."
            ),
            latency_ms=latency_ms,
        )

    choices = data.get("choices")
    content = (
        choices[0].get("message", {}).get("content")
        if isinstance(choices, list) and choices and isinstance(choices[0], dict)
        else None
    )
    if not isinstance(content, str) or not content.strip():
        return VisionAnalysisOutcome(
            status="invalid_json",
            model_id=f"openrouter:{model_id}",
            error_code="cloud_empty_response",
            error_message="Cloud vision model returned an empty response.",
            latency_ms=latency_ms,
        )

    cleaned = _CODE_FENCE.sub("", content.strip())
    try:
        parsed = _normalize_cloud_json(json.loads(cleaned))
    except (json.JSONDecodeError, ValidationError, TypeError, ValueError):
        return VisionAnalysisOutcome(
            status="invalid_json",
            model_id=f"openrouter:{model_id}",
            error_code="cloud_invalid_json",
            error_message="Cloud vision model returned unreadable structured JSON.",
            latency_ms=latency_ms,
        )

    return VisionAnalysisOutcome(
        status="ok",
        payload=parsed,
        model_id=f"openrouter:{model_id}",
        latency_ms=latency_ms,
    )


async def analyze_diagram_openrouter(
    crop_png: bytes,
    *,
    diagram_id: str,
    page: int,
    vision_settings: DiagramVisionSettings,
    caption: str | None = None,
    ocr_result: DiagramOcrResult | None = None,
    http_fn: HttpJsonFn | None = None,
    openrouter_http_fn: OpenRouterHttpFn | None = None,
) -> VisionAnalysisOutcome:
    return await asyncio.to_thread(
        analyze_diagram_openrouter_sync,
        crop_png,
        diagram_id=diagram_id,
        page=page,
        vision_settings=vision_settings,
        caption=caption,
        ocr_result=ocr_result,
        http_fn=http_fn,
        openrouter_http_fn=openrouter_http_fn,
    )


def ask_about_diagram_sync(
    crop_png: bytes,
    *,
    diagram: Diagram,
    question: str,
    use_cloud: bool,
    vision_settings: DiagramVisionSettings,
    ollama_base_url: str,
    http_fn: HttpJsonFn | None = None,
    openrouter_http_fn: OpenRouterHttpFn | None = None,
) -> DiagramAskResponse:
    """Answer a follow-up question grounded strictly in this diagram crop and verified graph."""
    comps_summary = (
        ", ".join(f"{n.label} ({n.kind})" for n in diagram.nodes[:12]) or "none detected"
    )
    edges_summary = (
        "; ".join(
            f"{e.source} -> {e.target} [{e.verification_status or 'unverified'}]"
            for e in diagram.edges[:10]
        )
        or "no verified edges"
    )
    ocr_summary = (
        ", ".join(t.text for t in diagram.ocr.tokens[:25])
        if diagram.ocr and diagram.ocr.tokens
        else "none"
    )
    b64_img = _encode_image_for_vision(crop_png, vision_settings.diagram_max_crop_dim)
    prompt = (
        "Answer the student's question about ONLY this diagram crop and verified context below.\n"
        "Do not invent unread values or unverified connections. State any uncertainty clearly.\n"
        f"Title: {diagram.visible_title or diagram.title}\n"
        f"Components: {comps_summary}\n"
        f"Relationships: {edges_summary}\n"
        f"OCR tokens: {ocr_summary}\n"
        f"Existing explanation: "
        f"{diagram.explanation.purpose if diagram.explanation else diagram.summary}\n\n"
        f"Student question: {question}"
    )

    if use_cloud:
        model_id = vision_settings.openrouter_diagram_model.strip() or DEFAULT_OPENROUTER_MODEL
        if not is_strictly_free_model(model_id):
            raise ValueError("Only free OpenRouter models are permitted.")
        api_key = (
            vision_settings.openrouter_api_key.get_secret_value().strip()
            if vision_settings.openrouter_api_key is not None
            else ""
        )
        if not api_key and openrouter_http_fn is None and http_fn is None:
            return DiagramAskResponse(
                answer="Cloud diagram mode is not configured on the school server.",
                uncertainties=diagram.uncertainties,
                model_id=f"openrouter:{model_id}",
                origin="deterministic-fallback",
            )
        caller = (
            openrouter_http_fn
            or (_adapt_legacy_http(http_fn) if http_fn is not None else None)
            or _http_openrouter
        )
        try:
            code, hdrs, data = caller(
                vision_settings.openrouter_base_url.strip().rstrip("/"),
                "POST",
                "/chat/completions",
                {
                    "model": model_id,
                    "temperature": 0.2,
                    "max_tokens": 700,
                    "messages": [
                        {
                            "role": "user",
                            "content": [
                                {"type": "text", "text": prompt},
                                {
                                    "type": "image_url",
                                    "image_url": {"url": f"data:image/png;base64,{b64_img}"},
                                },
                            ],
                        }
                    ],
                },
                api_key,
                vision_settings.openrouter_timeout_seconds,
            )
            rem, _reset = _rate_limits_from_headers(hdrs)
            if code < 400:
                choices = data.get("choices")
                text = (
                    choices[0].get("message", {}).get("content")
                    if isinstance(choices, list) and choices and isinstance(choices[0], dict)
                    else None
                )
                if isinstance(text, str) and text.strip():
                    return DiagramAskResponse(
                        answer=" ".join(text.split()).strip(),
                        uncertainties=diagram.uncertainties[:3],
                        model_id=f"openrouter:{model_id}",
                        origin="cloud-free",
                        rate_limit_remaining=rem,
                    )
        except (urllib.error.URLError, OSError, TimeoutError):
            pass

    # Local vision follow-up via Ollama when enabled.
    local_model = vision_settings.diagram_vision_model
    try:
        from saha_server.providers.tutor import TutorUnavailableError, _http_json

        lcaller = http_fn or _http_json
        lcode, ldata = lcaller(
            ollama_base_url,
            "POST",
            "/api/chat",
            {
                "model": local_model,
                "stream": False,
                "think": False,
                "messages": [{"role": "user", "content": prompt, "images": [b64_img]}],
            },
            min(vision_settings.diagram_vision_timeout_seconds, 25.0),
        )
        if lcode < 400:
            msg = ldata.get("message")
            ltext = msg.get("content") if isinstance(msg, dict) else None
            if isinstance(ltext, str) and ltext.strip():
                return DiagramAskResponse(
                    answer=" ".join(ltext.split()).strip(),
                    uncertainties=diagram.uncertainties[:3],
                    model_id=local_model,
                    origin="local-vision",
                )
    except (TutorUnavailableError, urllib.error.URLError, OSError, TimeoutError):
        pass

    # Factual deterministic grounded fallback from verified components/OCR/explanation.
    parts = [
        diagram.explanation.purpose
        if diagram.explanation and diagram.explanation.purpose
        else diagram.summary
    ]
    if diagram.nodes:
        parts.append(f"Visible components: {comps_summary}.")
    if ocr_summary != "none":
        parts.append(f"OCR labels: {ocr_summary}.")
    return DiagramAskResponse(
        answer=" ".join(p for p in parts if p).strip()
        or "Only partial information could be verified from this diagram crop.",
        uncertainties=diagram.uncertainties[:4],
        model_id="grounded-diagram-context",
        origin="deterministic-fallback",
    )
