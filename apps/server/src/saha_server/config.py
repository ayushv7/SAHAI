"""Server settings, read from the environment and an optional .env file."""

import re
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[4]
SERVER_ROOT = Path(__file__).resolve().parents[2]
_IN_SOURCE_TREE = (SERVER_ROOT / "pyproject.toml").is_file()
_DEFAULT_DATA_DIR = SERVER_ROOT / "data" if _IN_SOURCE_TREE else Path("data")
_DEFAULT_ENV_FILES: tuple[Path, ...] | str = (
    (Path(".env"), SERVER_ROOT / ".env") if _IN_SOURCE_TREE else ".env"
)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=_DEFAULT_ENV_FILES, extra="ignore")

    app_env: Literal["development", "test", "production"] = "development"
    # Production refuses simulated providers unless this is set; the Demo badge still shows.
    allow_demo_providers: bool = False
    cors_origins: str = ""

    host: str = "0.0.0.0"  # noqa: S104 - the school server must be reachable on the LAN
    # Student server (open on the LAN) and teacher server (SPEC "Servers").
    port: int = 8000
    teacher_port: int = 8001
    # Port in student join links, if students reach the app elsewhere (the Vite dev server).
    student_public_port: int | None = None
    # Address shown in join links. Auto-detected when unset; set it when running in Docker.
    lan_host: str | None = None
    data_dir: Path = _DEFAULT_DATA_DIR
    fixtures_dir: Path = REPO_ROOT / "fixtures"
    # Built web app to serve in school-server mode (docker compose). Unset in development.
    web_dist: Path | None = None
    teacher_web_dist: Path | None = None
    # Mark the teacher cookie Secure when the teacher server sits behind HTTPS.
    secure_cookie: bool = False
    # How often the student server checks the database for classes started or ended.
    watch_interval_s: float = 0.5

    speech: Literal["scripted", "whisper"] = "scripted"
    lecture_script: str = "lecture/electric-circuits.json"
    # Seconds the scripted lecture spends on each line.
    lecture_pace_seconds: float = 4.0

    # Local Whisper settings (used when SPEECH=whisper).
    whisper_model: str = "small"
    whisper_model_path: Path | None = None
    whisper_device: str = "cpu"
    whisper_compute_type: str = "int8"
    whisper_language: str | None = "en"
    whisper_local_files_only: bool = True
    whisper_cpu_threads: int = Field(default=0, ge=0, le=64)
    whisper_vad_threshold: float = Field(default=0.5, ge=0.0, le=1.0)
    whisper_min_silence_ms: int = Field(default=500, ge=100, le=5000)
    whisper_max_concurrent: int = Field(default=1, ge=1, le=4)
    whisper_max_queue: int = Field(default=2, ge=0, le=16)
    whisper_max_chunk_seconds: float = Field(default=30.0, gt=0.0, le=120.0)
    max_audio_chunk_bytes: int = Field(default=5 * 1024 * 1024, ge=1024, le=20 * 1024 * 1024)
    # Raw classroom audio is not kept unless the school opts in; kept clips expire.
    allow_audio_retention: bool = False
    audio_retention_days: int = Field(default=7, ge=1, le=365)

    tutor: Literal["cached", "ollama"] = "cached"
    tutor_dir: str = "tutor"
    quiz_dir: str = "quiz"

    # Local Ollama settings (used when TUTOR=ollama).
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen3.5:4b-q4_K_M"
    ollama_context_length: int = Field(default=4096, ge=512, le=131072)
    ollama_timeout_seconds: float = Field(default=30.0, gt=0.0, le=300.0)
    ollama_keep_alive: str = "5m"
    tutor_max_concurrent: int = Field(default=1, ge=1, le=8)
    tutor_max_queue: int = Field(default=6, ge=0, le=32)
    # Shared by every local-LLM task (tutor, translation, notes, gloss); interactive goes first.
    ollama_queue_timeout_seconds: float = Field(default=30.0, gt=0.0, le=600.0)
    ollama_tags_cache_seconds: float = Field(default=30.0, ge=0.0, le=3600.0)
    tutor_rate_limit_per_minute: int = Field(default=30, ge=1, le=300)

    # Student documents in other languages are translated to English by the local model.
    # Off keeps tests deterministic; .env.example turns it on.
    translation: Literal["off", "ollama"] = "off"
    # Experimental machine sign view (Spec2 §0.4). ISL by default: SAHA targets Indian schools.
    sign_language: Literal["isl", "asl"] = "isl"
    # Optional cloud model (Groq), configured by the school in the teacher console; off by
    # default and never a silent fallback. The key may also come from XAI_API_KEY.
    xai_api_key: SecretStr | None = None
    xai_base_url: str = "https://api.groq.com/openai/v1"
    xai_timeout_seconds: float = Field(default=60.0, gt=0.0, le=300.0)
    # Encrypts stored API keys; generated into data/secret.key (mode 0600) when unset.
    saha_secret_key: SecretStr | None = None
    # Development only: serve deterministic lesson-text questions before a teacher approves them,
    # labelled "Draft — not teacher-checked". Ignored in production.
    quiz_auto_approve_ulr: bool = False
    student_uploads: bool = True
    student_upload_rate_per_hour: int = Field(default=20, ge=1, le=500)
    student_lesson_retention_days: int = Field(default=90, ge=1, le=3650)

    diagram: Literal["preverified", "ocr", "gemini"] = "preverified"
    diagram_dir: str = "diagrams"
    diagram_confidence_threshold: float = Field(default=0.80, ge=0.0, le=1.0)
    gemini_api_key: str | None = None
    # Checked 2026-12-12 on Google's deprecations page: gemini-2.5-flash shut down 2026-12-01 and
    # now routes to gemini-3.5-flash-lite. Image input for it was not confirmed there.
    gemini_model: str = "gemini-3.5-flash-lite"

    # Universal Lesson Representation (ULR) and local Tesseract OCR settings.
    ocr_enabled: bool = True
    # Analyse every uploaded page that has a figure (local OCR), so diagrams can be explained.
    auto_analyze_diagrams: bool = True
    ocr_language: str = "eng"
    ocr_dpi: int = Field(default=200, ge=100, le=400)
    ocr_min_chars: int = Field(default=40, ge=10, le=500)
    ocr_uncertain_confidence: float = Field(default=0.65, ge=0.0, le=1.0)
    ocr_timeout_seconds: float = Field(default=30.0, gt=1.0, le=120.0)
    max_ocr_concurrent: int = Field(default=2, ge=1, le=8)

    max_upload_bytes: int = 20 * 1024 * 1024

    @field_validator("data_dir")
    @classmethod
    def _resolve_data_dir(cls, value: Path) -> Path:
        if not value.is_absolute() and _IN_SOURCE_TREE:
            return (SERVER_ROOT / value).resolve()
        return value

    @field_validator("ollama_base_url")
    @classmethod
    def _validate_ollama_url(cls, value: str) -> str:
        cleaned = value.strip().rstrip("/")
        parsed = urlsplit(cleaned)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError("OLLAMA_BASE_URL must be an http:// or https:// URL.")
        return cleaned

    @field_validator(
        "ollama_model",
        "ollama_keep_alive",
        "whisper_model",
        "whisper_device",
        "whisper_compute_type",
    )
    @classmethod
    def _non_empty(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Value must not be empty.")
        return cleaned

    @field_validator("ocr_language")
    @classmethod
    def _validate_ocr_language(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not re.fullmatch(r"[a-z]{3}(?:\+[a-z]{3})*", cleaned):
            raise ValueError(
                "OCR_LANGUAGE must be 3-letter Tesseract codes (e.g. 'eng', 'eng+hin')."
            )
        return cleaned

    @field_validator("whisper_language")
    @classmethod
    def _clean_language(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if not cleaned or cleaned == "auto":
            return None
        return cleaned

    @property
    def database_path(self) -> Path:
        return self.data_dir / "saha.sqlite3"

    @property
    def files_dir(self) -> Path:
        return self.data_dir / "files"

    @property
    def audio_dir(self) -> Path:
        return self.data_dir / "audio"

    @property
    def cors_origin_list(self) -> list[str]:
        origins: list[str] = []
        for raw in self.cors_origins.split(","):
            cleaned = raw.strip().rstrip("/")
            if not cleaned:
                continue
            parsed = urlsplit(cleaned)
            if parsed.scheme in {"http", "https"} and parsed.netloc:
                origins.append(cleaned)
        return origins


# Gemini ids Google lists as shut down (deprecations page, checked 2026-12-12).
DEPRECATED_GEMINI_MODELS = frozenset(
    {
        "gemini-2.5-flash",
        "gemini-2.5-flash-preview-05-20",
        "gemini-2.5-flash-preview-09-2025",
        "gemini-2.5-flash-lite-preview-09-2025",
    }
)


def gemini_model_warning(settings: Settings) -> str | None:
    if settings.diagram == "gemini" and settings.gemini_model in DEPRECATED_GEMINI_MODELS:
        return (
            f"GEMINI_MODEL={settings.gemini_model} is shut down by Google; requests may be"
            " rerouted or fail. Choose a current model."
        )
    return None


def validate_production_settings(settings: Settings) -> None:
    """Refuse startup in APP_ENV=production if simulated or unsafe settings are active."""
    if settings.app_env != "production":
        return
    issues: list[str] = []
    demo_ok = settings.allow_demo_providers
    if settings.speech == "scripted" and not demo_ok:
        issues.append("SPEECH cannot be 'scripted' in production; configure SPEECH=whisper.")
    if settings.tutor == "cached" and not demo_ok:
        issues.append("TUTOR cannot be 'cached' in production; configure TUTOR=ollama.")
    if settings.diagram == "preverified" and not demo_ok:
        issues.append(
            "DIAGRAM cannot be 'preverified' in production;"
            " configure DIAGRAM=ocr or DIAGRAM=gemini."
        )
    if not settings.ocr_enabled:
        issues.append("OCR_ENABLED must be true in production to handle scanned documents.")
    if settings.whisper_model_path is not None and not settings.whisper_model_path.exists():
        issues.append(f"WHISPER_MODEL_PATH does not exist: {settings.whisper_model_path}")
    if "*" in settings.cors_origins:
        issues.append("CORS_ORIGINS cannot contain wildcard '*' in production.")
    if issues:
        detail = "\n - ".join(issues)
        raise RuntimeError(
            f"Refusing to start SAHA in unsafe production configuration:\n - {detail}"
        )
