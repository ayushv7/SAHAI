"""Machine translation of student documents into English (Spec2 §0.2), by the local model.

The original text is always kept next to the translation. A translation that loses a number,
unit or formula from the source is flagged for review instead of trusted.
"""

from __future__ import annotations

import asyncio
import re
from collections import Counter
from typing import Protocol

from pydantic import BaseModel

from saha_server.config import Settings
from saha_server.providers.tutor import TutorUnavailableError, _http_json

# Unicode blocks of the scripts Indian school texts use. The language is the script's main one:
# shortcut: Devanagari is reported as Hindi (also Marathi, Nepali); Latin-script languages other
# than English are not detected. Add a detector (e.g. lingua) if schools need either.
_SCRIPTS: list[tuple[int, int, str]] = [
    (0x0900, 0x097F, "Hindi"),
    (0x0980, 0x09FF, "Bengali"),
    (0x0A00, 0x0A7F, "Punjabi"),
    (0x0A80, 0x0AFF, "Gujarati"),
    (0x0B00, 0x0B7F, "Odia"),
    (0x0B80, 0x0BFF, "Tamil"),
    (0x0C00, 0x0C7F, "Telugu"),
    (0x0C80, 0x0CFF, "Kannada"),
    (0x0D00, 0x0D7F, "Malayalam"),
    (0x0600, 0x06FF, "Urdu"),
]
_MIN_SCRIPT_SHARE = 0.3

# Digits in Indian scripts, mapped to 0-9 so "५" and "5" compare equal.
_DIGITS = {start + 0x66 + d: str(d) for start, _, _ in _SCRIPTS[:-1] for d in range(10)}
_DIGITS.update({0x06F0 + d: str(d) for d in range(10)} | {0x0660 + d: str(d) for d in range(10)})
# Latin-script tokens inside non-English text: numbers, units, symbols and formulas.
_KEPT_TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9Ω°%^.]*")


def detect_language(text: str) -> str | None:
    """The language of `text` if it is mostly in a non-Latin Indian script, else None."""
    letters = [ord(c) for c in text if c.isalpha()]
    if not letters:
        return None
    counts = Counter(
        name for code in letters for start, end, name in _SCRIPTS if start <= code <= end
    )
    if not counts:
        return None
    name, count = counts.most_common(1)[0]
    return name if count / len(letters) >= _MIN_SCRIPT_SHARE else None


def kept_tokens_missing(source: str, translation: str) -> list[str]:
    """Numbers, units and formula tokens of `source` that `translation` lost."""

    def tokens(text: str) -> Counter[str]:
        return Counter(t.rstrip(".") for t in _KEPT_TOKEN.findall(text.translate(_DIGITS)))

    return sorted((tokens(source) - tokens(translation)).elements())


class TranslationUnavailableError(RuntimeError):
    pass


class TranslationProvider(Protocol):
    name: str

    async def translate(self, text: str, language: str) -> str: ...


SYSTEM = (
    "You translate school textbook passages into plain English for students. Translate the"
    " passage faithfully. Keep every number, unit, symbol, variable name and formula exactly as"
    " written, in Western digits. Do not add explanations. Reply only with the JSON object."
)
SCHEMA = {
    "type": "object",
    "properties": {"english": {"type": "string"}},
    "required": ["english"],
}


class Answer(BaseModel):
    english: str


class OllamaTranslator:
    name = "Local model"

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    async def translate(self, text: str, language: str) -> str:
        s = self.settings
        payload = {
            "model": s.ollama_model,
            "stream": False,
            "think": False,
            "keep_alive": s.ollama_keep_alive,
            "format": SCHEMA,
            "options": {"num_ctx": s.ollama_context_length, "temperature": 0.1},
            "messages": [
                {"role": "system", "content": SYSTEM},
                {"role": "user", "content": f"Passage in {language}:\n{text}"},
            ],
        }
        try:
            code, data = await asyncio.to_thread(
                _http_json,
                s.ollama_base_url,
                "POST",
                "/api/chat",
                payload,
                s.ollama_timeout_seconds,
            )
        except TutorUnavailableError as error:
            raise TranslationUnavailableError(str(error)) from error
        message = data.get("message")
        content = message.get("content") if isinstance(message, dict) else None
        if code >= 400 or not isinstance(content, str):
            raise TranslationUnavailableError(f"The local model could not translate ({code}).")
        match = re.search(r"\{.*\}", content, re.DOTALL)
        try:
            english = Answer.model_validate_json(match.group(0) if match else content).english
        except ValueError as error:
            raise TranslationUnavailableError("The local model returned no translation.") from error
        if not english.strip():
            raise TranslationUnavailableError("The local model returned an empty translation.")
        return english.strip()


def create_translator(settings: Settings) -> TranslationProvider | None:
    return OllamaTranslator(settings) if settings.translation == "ollama" else None
