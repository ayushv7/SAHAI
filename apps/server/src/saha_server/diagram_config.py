"""Configuration for local vision-language and OCR diagram analysis.

Kept separate from saha_server.config so concurrent cloud/core settings changes stay isolated.
"""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from saha_server.config import SERVER_ROOT, Settings

_IN_SOURCE_TREE = (SERVER_ROOT / "pyproject.toml").is_file()
_ENV_FILES: tuple[Path, ...] | str = (
    (Path(".env"), SERVER_ROOT / ".env") if _IN_SOURCE_TREE else ".env"
)

PIPELINE_VERSION = "2.0.0"


class DiagramVisionSettings(BaseSettings):
    """Settings for the local multi-stage diagram pipeline."""

    model_config = SettingsConfigDict(env_file=_ENV_FILES, extra="ignore")

    diagram_vision_enabled: bool = True
    diagram_vision_model: str = "qwen3-vl:2b"
    diagram_vision_base_url: str | None = None
    diagram_vision_timeout_seconds: float = Field(default=60.0, gt=0.0, le=300.0)
    diagram_vision_num_ctx: int = Field(default=4096, ge=1024, le=32768)
    diagram_vision_num_predict: int = Field(default=4096, ge=256, le=16384)
    diagram_pipeline_version: str = PIPELINE_VERSION
    diagram_max_concurrent: int = Field(default=1, ge=1, le=4)
    diagram_crop_dpi: int = Field(default=220, ge=120, le=400)
    diagram_max_crop_dim: int = Field(default=1280, ge=512, le=2048)
    diagram_ocr_engine: Literal["tesseract", "auto"] = "tesseract"
    diagram_preload_next: bool = True
    # Optional open-source OpenAI-compatible online VLM fallback when local vision isn't up to mark.
    diagram_online_enabled: bool = False
    diagram_online_base_url: str = "https://router.huggingface.co/v1"
    diagram_online_model: str = "Qwen/Qwen2.5-VL-7B-Instruct"
    diagram_online_api_key: SecretStr | None = None
    diagram_online_timeout_seconds: float = Field(default=35.0, gt=0.0, le=120.0)
    # Free OpenRouter vision inference for optional student-profile Cloud Diagram Mode.
    openrouter_api_key: SecretStr | None = None
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    openrouter_diagram_model: str = "nvidia/nemotron-3.5-super-vl:free"
    openrouter_diagram_license: str = "OpenMDW-1.1"
    openrouter_timeout_seconds: float = Field(default=45.0, gt=0.0, le=120.0)

    def effective_base_url(self, settings: Settings) -> str:
        url = self.diagram_vision_base_url or settings.ollama_base_url
        return url.strip().rstrip("/")

    def crops_dir(self, settings: Settings) -> Path:
        return settings.data_dir / "diagram_crops"


def load_diagram_vision_settings(settings: Settings | None = None) -> DiagramVisionSettings:
    """Load diagram settings, respecting explicit test overrides when _env_file is absent."""
    if settings is not None and settings.app_env == "test":
        return DiagramVisionSettings(_env_file=None)
    return DiagramVisionSettings()
