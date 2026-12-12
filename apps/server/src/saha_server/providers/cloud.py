"""Optional cloud model: Groq through its OpenAI-compatible API (Spec2 §0.6).

Off by default. A feature uses Groq only when the school turned that feature on in the teacher
console AND the request asks for it; a failure is shown, never replaced by the local model (and the
local model never falls back to the cloud). The API key is stored encrypted and never returned.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from cryptography.fernet import Fernet, InvalidToken

from saha_server import notes
from saha_server.config import Settings
from saha_server.providers import translation
from saha_server.providers.tutor import TutorUnavailableError, _http_json
from saha_server.repository import Repository
from saha_server.schemas import TranscriptLine

CloudFeature = Literal["translation", "notes"]
CLOUD_FEATURES: tuple[CloudFeature, ...] = ("translation", "notes")
CLOUD_LABEL = "Cloud · online (Groq)"
_KEY = "cloud.xai_key"
_MODEL = "cloud.model"
_LOG = "cloud.enable_log"
_RETRIES = 2
_REASON_MAX = 200


class CloudUnavailableError(RuntimeError):
    pass


def fernet(settings: Settings) -> Fernet:
    """SAHA_SECRET_KEY, or a key generated once into data/secret.key readable only by SAHA."""
    if settings.saha_secret_key is not None:
        return Fernet(settings.saha_secret_key.get_secret_value().encode())
    path = settings.data_dir / "secret.key"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as handle:
            handle.write(Fernet.generate_key())
    return Fernet(Path(path).read_bytes().strip())


@dataclass
class CloudConfig:
    api_key: str | None
    model: str | None
    enabled: dict[str, bool]


class CloudSettings:
    """The school's cloud choices, kept in SQLite; the key encrypted with Fernet."""

    def __init__(self, repo: Repository, settings: Settings) -> None:
        self.repo = repo
        self.settings = settings

    def config(self) -> CloudConfig:
        stored = self.repo.setting(_KEY)
        key: str | None = None
        if stored:
            try:
                key = fernet(self.settings).decrypt(stored.encode()).decode()
            except InvalidToken:
                key = None  # the secret changed: the teacher must enter the key again
        elif self.settings.xai_api_key is not None:
            key = self.settings.xai_api_key.get_secret_value()
        return CloudConfig(
            api_key=key,
            model=self.repo.setting(_MODEL),
            enabled={f: self.repo.setting(f"cloud.{f}") == "true" for f in CLOUD_FEATURES},
        )

    def set_key(self, api_key: str | None) -> None:
        value = fernet(self.settings).encrypt(api_key.encode()).decode() if api_key else ""
        self.repo.set_setting(_KEY, value)

    def set_model(self, model: str) -> None:
        self.repo.set_setting(_MODEL, model)

    def set_enabled(self, feature: CloudFeature, enabled: bool) -> None:
        self.repo.set_setting(f"cloud.{feature}", "true" if enabled else "false")
        log = json.loads(self.repo.setting(_LOG) or "[]")
        # Who and when, never content. One school PIN, so "who" is the teacher console.
        log.append(
            {"feature": feature, "enabled": enabled, "by": "teacher console", "at": time.time()}
        )
        self.repo.set_setting(_LOG, json.dumps(log[-200:]))

    def enable_log(self) -> list[dict[str, object]]:
        entries: list[dict[str, object]] = json.loads(self.repo.setting(_LOG) or "[]")
        return entries

    def client(self, feature: CloudFeature) -> GrokClient | None:
        """A client only when the feature is on and a key and model are set."""
        cfg = self.config()
        if not cfg.enabled.get(feature) or not cfg.api_key or not cfg.model:
            return None
        return GrokClient(self.settings, cfg.api_key, cfg.model)


def _reason(data: dict[str, Any]) -> str:
    """Groq's own explanation (e.g. "Incorrect API key provided"), so the teacher can act on it."""
    error = data.get("error")
    if isinstance(error, dict):
        error = error.get("message")
    if not isinstance(error, str) or not error.strip():
        return "."
    text = " ".join(error.split())
    return f": {text[:_REASON_MAX]}{'…' if len(text) > _REASON_MAX else ''}"


class GrokClient:
    def __init__(self, settings: Settings, api_key: str, model: str) -> None:
        self.base_url = settings.xai_base_url
        self.timeout = settings.xai_timeout_seconds
        self.model = model
        self._auth = {"Authorization": f"Bearer {api_key}"}

    async def _call(
        self, method: str, path: str, payload: dict[str, object] | None
    ) -> dict[str, Any]:
        last = "The cloud model could not be reached."
        for attempt in range(_RETRIES):
            try:
                code, data = await asyncio.to_thread(
                    _http_json, self.base_url, method, path, payload, self.timeout, self._auth
                )
            except TutorUnavailableError:
                code, data = 0, {}
            if 200 <= code < 300:
                return data
            if code in {400, 401, 403, 404}:
                raise CloudUnavailableError(
                    f"The cloud model refused the request ({code}){_reason(data)}"
                )
            last = f"The cloud model is unavailable ({code or 'no connection'})."
            await asyncio.sleep(0.5 * 2**attempt)
        raise CloudUnavailableError(last)

    async def models(self) -> list[str]:
        data = await self._call("GET", "/models", None)
        items = data.get("data")
        if not isinstance(items, list):
            raise CloudUnavailableError("The cloud model list could not be read.")
        return sorted(str(m["id"]) for m in items if isinstance(m, dict) and "id" in m)

    async def json_chat(self, system: str, user: str, schema: dict[str, object]) -> str:
        data = await self._call(
            "POST",
            "/chat/completions",
            {
                "model": self.model,
                "temperature": 0.1,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": user},
                ],
                "response_format": {
                    "type": "json_schema",
                    "json_schema": {"name": "saha", "schema": schema},
                },
            },
        )
        choices = data.get("choices")
        content = (
            choices[0].get("message", {}).get("content")
            if isinstance(choices, list) and choices and isinstance(choices[0], dict)
            else None
        )
        if not isinstance(content, str):
            raise CloudUnavailableError("The cloud model returned no answer.")
        return content


_JSON = re.compile(r"\{.*\}", re.DOTALL)


class GrokTranslator:
    """TranslationProvider backed by Groq. Same prompt and checks as the local translator."""

    name = CLOUD_LABEL

    def __init__(self, client: GrokClient) -> None:
        self.client = client

    async def translate(self, text: str, language: str) -> str:
        try:
            raw = await self.client.json_chat(
                translation.SYSTEM, f"Passage in {language}:\n{text}", translation.SCHEMA
            )
            match = _JSON.search(raw)
            english = translation.Answer.model_validate_json(
                match.group(0) if match else raw
            ).english
        except (CloudUnavailableError, ValueError) as error:
            raise translation.TranslationUnavailableError(str(error)) from error
        if not english.strip():
            raise translation.TranslationUnavailableError(
                "The cloud model returned an empty translation."
            )
        return english.strip()


class GrokNotes:
    """NotesProvider backed by Groq; notes go through the same grounding validator."""

    name = CLOUD_LABEL

    def __init__(self, client: GrokClient) -> None:
        self.client = client
        self.model = f"grok:{client.model}"

    async def draft(self, lines: list[TranscriptLine]) -> str:
        try:
            return await self.client.json_chat(
                notes.SYSTEM, notes.transcript_prompt(lines), notes.SCHEMA
            )
        except CloudUnavailableError as error:
            raise notes.NotesUnavailableError(str(error)) from error
