"""Production observability: correlation IDs, structured logging, limiters, readiness probes."""

from __future__ import annotations

import contextlib
import http.client
import json
import logging
import os
import shutil
import subprocess
from collections.abc import Iterator
from contextvars import ContextVar
from pathlib import Path
from urllib.parse import urlsplit

from saha_server.config import Settings
from saha_server.db import Database
from saha_server.diagram_config import load_diagram_vision_settings
from saha_server.diagram_pipeline.vision import check_local_vision_runtime
from saha_server.providers.diagram import DiagramExtractor
from saha_server.providers.speech import SpeechProvider, WhisperSpeechProvider
from saha_server.providers.tutor import OllamaTutor, TutorProvider
from saha_server.schemas import (
    DatabaseHealth,
    ProviderDiagnostic,
    ProviderState,
    ReadinessResponse,
)

request_id_var: ContextVar[str] = ContextVar("saha_request_id", default="-")
_CONFIGURED_LOGGING = False


class RequestIdFilter(logging.Filter):
    """Attach the active request correlation id to every log record."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id_var.get("-")
        return True


class JsonFormatter(logging.Formatter):
    """One JSON object per line, for journald and docker logs."""

    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "ts": self.formatTime(record),
            "level": record.levelname,
            "logger": record.name,
            "request_id": getattr(record, "request_id", "-"),
            "message": record.getMessage(),
        }
        if record.exc_info:
            entry["exc"] = self.formatException(record.exc_info)
        return json.dumps(entry)


def configure_logging() -> None:
    """Ensure server logs emit timestamp, level, correlation id, and logger consistently."""
    global _CONFIGURED_LOGGING
    if _CONFIGURED_LOGGING:
        return
    root = logging.getLogger("saha_server")
    root.setLevel(logging.INFO)
    if not root.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(JsonFormatter())
        handler.addFilter(RequestIdFilter())
        root.addHandler(handler)
    _CONFIGURED_LOGGING = True


def _whisper_cache_available(model_name: str, model_path: Path | None) -> tuple[bool, str | None]:
    if model_path is not None:
        if model_path.is_dir():
            return (True, None)
        return (False, "Configured Whisper model directory was not found.")
    try:
        __import__("faster_whisper")
    except ImportError:
        return (False, "faster-whisper package is not installed.")
    if Path(model_name).is_dir():
        return (True, None)
    hf_hub = Path.home() / ".cache" / "huggingface" / "hub"
    slug = f"models--Systran--faster-whisper-{model_name}"
    if (hf_hub / slug).is_dir():
        return (True, None)
    if any(hf_hub.glob(f"models--*{model_name}*")) if hf_hub.is_dir() else False:
        return (True, None)
    return (False, f"Whisper '{model_name}' weights not found in local Hugging Face cache.")


def _probe_speech(speech: SpeechProvider, settings: Settings) -> ProviderDiagnostic:
    if speech.simulated:
        return ProviderDiagnostic(
            kind="speech",
            name=speech.name,
            state="simulated",
            simulated=True,
            detail="Using scripted demo captions.",
        )
    if isinstance(speech, WhisperSpeechProvider):
        if speech._model is not None:
            return ProviderDiagnostic(
                kind="speech",
                name=speech.name,
                state="healthy",
                simulated=False,
                detail=f"Model '{speech.model_name}' loaded ({speech.compute_type}).",
            )
        if not speech.local_files_only:
            return ProviderDiagnostic(
                kind="speech",
                name=speech.name,
                state="healthy",
                simulated=False,
                detail=f"Model '{speech.model_name}' configured.",
            )
        ok, detail = _whisper_cache_available(settings.whisper_model, settings.whisper_model_path)
        return ProviderDiagnostic(
            kind="speech",
            name=speech.name,
            state="healthy" if ok else "unavailable",
            simulated=False,
            detail=detail or f"Model '{settings.whisper_model}' cached offline.",
        )
    return ProviderDiagnostic(kind="speech", name=speech.name, state="healthy", simulated=False)


def _probe_ollama_sync(ollama: OllamaTutor) -> tuple[ProviderState, str]:
    parsed = urlsplit(ollama.base_url)
    host = parsed.hostname or ""
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    prefix = parsed.path.rstrip("/")
    conn = (
        http.client.HTTPSConnection(host, port, timeout=min(ollama.timeout_seconds, 2.0))
        if parsed.scheme == "https"
        else http.client.HTTPConnection(host, port, timeout=min(ollama.timeout_seconds, 2.0))
    )
    try:
        conn.request("GET", f"{prefix}/api/tags", headers={"Accept": "application/json"})
        resp = conn.getresponse()
        raw = resp.read()
    except (OSError, http.client.HTTPException, TimeoutError):
        return ("unavailable", "Ollama daemon is not reachable on the school server.")
    finally:
        conn.close()
    if resp.status >= 400:
        return ("unavailable", f"Ollama returned HTTP {resp.status}.")
    try:
        models = json.loads(raw.decode("utf-8")).get("models", [])
    except (UnicodeDecodeError, json.JSONDecodeError, AttributeError):
        return ("degraded", "Ollama returned an unexpected model list.")
    names = [
        str(n)
        for item in models
        if isinstance(item, dict)
        for n in (item.get("name"), item.get("model"))
        if isinstance(n, str)
    ]
    matched = any(
        n == ollama.model or (":" not in ollama.model and n == f"{ollama.model}:latest")
        for n in names
    )
    if not matched:
        return ("degraded", f"Model '{ollama.model}' is not installed in Ollama yet.")
    return ("healthy", f"Model '{ollama.model}' ready.")


def _probe_tutor(tutor: TutorProvider) -> ProviderDiagnostic:
    if tutor.simulated:
        return ProviderDiagnostic(
            kind="tutor",
            name=tutor.name,
            state="simulated",
            simulated=True,
            detail="Using pre-written cached demo answers.",
        )
    if isinstance(tutor, OllamaTutor):
        state, detail = _probe_ollama_sync(tutor)
        return ProviderDiagnostic(
            kind="tutor", name=tutor.name, state=state, simulated=False, detail=detail
        )
    return ProviderDiagnostic(kind="tutor", name=tutor.name, state="healthy", simulated=False)


def _probe_ocr(settings: Settings) -> ProviderDiagnostic:
    if not settings.ocr_enabled:
        return ProviderDiagnostic(
            kind="ocr",
            name="Tesseract OCR",
            state="degraded",
            simulated=False,
            detail="Scanned-page OCR is disabled (OCR_ENABLED=false).",
        )
    binary = shutil.which("tesseract")
    if binary is None:
        return ProviderDiagnostic(
            kind="ocr",
            name="Tesseract OCR",
            state="unavailable",
            simulated=False,
            detail="Tesseract binary not found; only selectable-text PDFs can be indexed.",
        )
    try:
        proc = subprocess.run(  # noqa: S603 - fixed binary + arguments
            [binary, "--list-langs"],
            capture_output=True,
            text=True,
            timeout=2.0,
            check=False,
        )
        available = {line.strip().lower() for line in proc.stdout.splitlines()[1:] if line.strip()}
        wanted = set(settings.ocr_language.split("+"))
        missing = sorted(wanted - available)
        if missing:
            return ProviderDiagnostic(
                kind="ocr",
                name="Tesseract OCR",
                state="degraded",
                simulated=False,
                detail=f"Missing Tesseract language pack(s): {', '.join(missing)}.",
            )
    except (subprocess.SubprocessError, OSError):
        return ProviderDiagnostic(
            kind="ocr",
            name="Tesseract OCR",
            state="degraded",
            simulated=False,
            detail="Could not query Tesseract language packs.",
        )
    return ProviderDiagnostic(
        kind="ocr",
        name="Tesseract OCR",
        state="healthy",
        simulated=False,
        detail=f"Languages ready: {settings.ocr_language}.",
    )


def _probe_diagram(
    diagrams: DiagramExtractor,
    ocr_diag: ProviderDiagnostic,
    settings: Settings | None = None,
) -> ProviderDiagnostic:
    if diagrams.simulated:
        return ProviderDiagnostic(
            kind="diagram",
            name=diagrams.name,
            state="simulated",
            simulated=True,
            detail="Using pre-verified diagram fixture graphs.",
        )
    if settings is not None and settings.diagram == "ocr":
        vs = load_diagram_vision_settings(settings)
        if not vs.diagram_vision_enabled:
            return ProviderDiagnostic(
                kind="diagram",
                name=diagrams.name,
                state="degraded",
                simulated=False,
                detail="Local vision model disabled (DIAGRAM_VISION_ENABLED=false).",
            )
        vision_check = check_local_vision_runtime(
            vs.effective_base_url(settings),
            vs.diagram_vision_model,
            timeout_seconds=1.5,
            use_cache=True,
        )
        if not vision_check.runtime_available:
            return ProviderDiagnostic(
                kind="diagram",
                name=diagrams.name,
                state="unavailable" if ocr_diag.state == "unavailable" else "degraded",
                simulated=False,
                detail=vision_check.detail or "Local Ollama vision runtime unavailable.",
            )
        if not vision_check.model_available:
            return ProviderDiagnostic(
                kind="diagram",
                name=diagrams.name,
                state="degraded",
                simulated=False,
                detail=vision_check.detail
                or f"Vision model '{vs.diagram_vision_model}' is not installed.",
            )
        if ocr_diag.state == "unavailable":
            return ProviderDiagnostic(
                kind="diagram",
                name=diagrams.name,
                state="degraded",
                simulated=False,
                detail="Local Tesseract OCR unavailable for diagram label extraction.",
            )
        return ProviderDiagnostic(
            kind="diagram",
            name=diagrams.name,
            state="healthy",
            simulated=False,
            detail=f"Local {vs.diagram_vision_model} ({vision_check.device}) + Tesseract ready.",
        )
    if ocr_diag.state == "unavailable":
        return ProviderDiagnostic(
            kind="diagram",
            name=diagrams.name,
            state="degraded",
            simulated=False,
            detail="Local Tesseract OCR unavailable for new diagram extraction.",
        )
    return ProviderDiagnostic(kind="diagram", name=diagrams.name, state="healthy", simulated=False)


def probe_readiness(
    *,
    db: Database,
    settings: Settings,
    speech: SpeechProvider,
    tutor: TutorProvider,
    diagrams: DiagramExtractor,
) -> ReadinessResponse:
    """Gather truthful DB and provider diagnostics without mutating state or leaking secrets."""
    db_ok, schema_version, integrity = db.health_check()
    writable_dir = settings.files_dir if settings.files_dir.exists() else settings.data_dir
    if db_ok and not os.access(writable_dir, os.W_OK):
        db_ok, integrity = False, "Files directory is not writable."
    db_health = DatabaseHealth(ok=db_ok, schema_version=schema_version, integrity=integrity)

    ocr_diag = _probe_ocr(settings)
    providers = [
        _probe_speech(speech, settings),
        _probe_tutor(tutor),
        _probe_diagram(diagrams, ocr_diag, settings),
        ocr_diag,
    ]

    if not db_ok:
        overall: ProviderState | str = "unavailable"
    elif any(p.state in {"unavailable", "degraded"} for p in providers):
        overall = "degraded"
    elif settings.app_env == "production" and any(p.simulated for p in providers):
        overall = "unavailable"
    else:
        overall = "healthy"

    # Clamp overall to ReadinessResponse allowed statuses.
    status_val = (
        "unavailable"
        if overall == "unavailable"
        else ("degraded" if overall == "degraded" else "healthy")
    )
    return ReadinessResponse(
        status=status_val,
        environment=settings.app_env,
        database=db_health,
        providers=providers,
    )


@contextlib.contextmanager
def request_correlation(correlation_id: str) -> Iterator[None]:  # pragma: no cover
    token = request_id_var.set(correlation_id)
    try:
        yield
    finally:
        request_id_var.reset(token)
