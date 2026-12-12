"""Adaptive sensory comfort calibration driven by learner profile and 1-to-5 check-in ratings.

Calibrates text size, highlight emphasis, and contrast contrast/glare levels (1..5 scale) for
neurodivergent, autistic, focus-sensitive, dyslexic, or low-vision learners using local Ollama
with deterministic sensory trajectory control when offline.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any, Literal

from pydantic import BaseModel, ValidationError

from saha_server.config import Settings
from saha_server.providers.tutor import TutorUnavailableError, _http_json
from saha_server.schemas import (
    AdaptiveHistoryItem,
    AdaptiveProperty,
    AdaptiveTuneResponse,
)

log = logging.getLogger(__name__)
_CODE_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)

_PROPERTY_LABELS: dict[AdaptiveProperty, str] = {
    "text": "text size",
    "highlight": "highlight emphasis",
    "contrast": "contrast & glare balance",
}


class _OllamaTunePick(BaseModel):
    new_level: int
    direction: Literal[-1, 1]
    settled: bool
    reason: str


_TUNE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "new_level": {"type": "integer", "minimum": 1, "maximum": 5},
        "direction": {"type": "integer", "enum": [-1, 1]},
        "settled": {"type": "boolean"},
        "reason": {"type": "string"},
    },
    "required": ["new_level", "direction", "settled", "reason"],
    "additionalProperties": False,
}


def _profile_direction(
    prop: AdaptiveProperty,
    current_level: int,
    pathways: list[str],
    preferred_direction: Literal[-1, 1] | None,
    history: list[AdaptiveHistoryItem],
) -> Literal[-1, 1]:
    if preferred_direction is not None:
        return preferred_direction

    same_prop = [h for h in history if h.property == prop]
    if same_prop:
        prev = same_prop[-1]
        prev_dir: Literal[-1, 1] = 1 if prev.applied_level >= prev.level else -1
        # If previous adjustment did not improve or lowered the comfort rating, flip direction.
        if same_prop[-1].rating >= 4:
            return prev_dir
        if len(same_prop) >= 2 and same_prop[-1].rating < same_prop[-2].rating:
            return -1 if prev_dir == 1 else 1
        if prev.applied_level == current_level and prev.level != prev.applied_level:
            return -1 if prev_dir == 1 else 1
        return prev_dir

    pset = set(pathways)
    if "low-vision" in pset:
        if current_level >= 5:
            return -1
        return 1
    if "focus" in pset:
        # Autism / sensory focus profile avoids harsh glare/contrast unless at the softest floor.
        if prop in {"contrast", "highlight"}:
            return -1 if current_level > 1 else 1
        return 1 if current_level < 3 else -1
    if "reading" in pset:
        if prop == "highlight":
            return -1 if current_level >= 4 else 1
        return 1 if current_level < 3 else -1
    return 1 if current_level < 3 else -1


def deterministic_tune(
    prop: AdaptiveProperty,
    *,
    current_level: int,
    rating: int,
    pathways: list[str],
    preferred_direction: Literal[-1, 1] | None = None,
    history: list[AdaptiveHistoryItem] | None = None,
) -> AdaptiveTuneResponse:
    """Compute a bounded, predictable sensory adjustment from profile + 1..5 comfort rating."""
    hist = history or []
    direction = _profile_direction(prop, current_level, pathways, preferred_direction, hist)
    prop_label = _PROPERTY_LABELS[prop]
    profile_name = ", ".join(pathways) if pathways else "general sensory balance"

    if rating == 5:
        return AdaptiveTuneResponse(
            property=prop,
            new_level=current_level,
            direction=direction,
            settled=True,
            reason=(
                f"Keeping {prop_label} at level {current_level}/5"
                f" — marked just right ({profile_name})."
            ),
            origin="profile-rule",
        )
    if rating == 4:
        same_good = sum(1 for h in hist if h.property == prop and h.rating >= 4)
        return AdaptiveTuneResponse(
            property=prop,
            new_level=current_level,
            direction=direction,
            settled=same_good >= 1,
            reason=f"Keeping {prop_label} steady at level {current_level}/5 since it feels good.",
            origin="profile-rule",
        )

    step = 2 if rating == 1 else 1
    candidate = current_level + direction * step
    if candidate > 5 or candidate < 1:
        # Reverse cleanly if already pushing into the boundary.
        direction = -1 if candidate > 5 else 1
        candidate = max(1, min(5, current_level + direction * step))
    if candidate == current_level:
        direction = -1 if current_level == 5 else 1
        candidate = max(1, min(5, current_level + direction))

    verb = (
        "Increased"
        if candidate > current_level
        else ("Softened" if prop in {"contrast", "highlight"} else "Reduced")
    )
    return AdaptiveTuneResponse(
        property=prop,
        new_level=candidate,
        direction=direction,
        settled=False,
        reason=(
            f"{verb} {prop_label} from level {current_level} to {candidate}/5 "
            f"based on your rating ({rating}/5) and profile ({profile_name})."
        ),
        origin="profile-rule",
    )


async def tune_adaptive_comfort(
    *,
    prop: AdaptiveProperty,
    current_level: int,
    rating: int,
    pathways: list[str],
    preferred_direction: Literal[-1, 1] | None,
    history: list[AdaptiveHistoryItem],
    settings: Settings,
    use_ollama: bool = True,
) -> AdaptiveTuneResponse:
    """Use local Ollama to calibrate comfort with sensory profile, falling back safely."""
    baseline = deterministic_tune(
        prop,
        current_level=current_level,
        rating=rating,
        pathways=pathways,
        preferred_direction=preferred_direction,
        history=history,
    )
    if rating >= 4 or not use_ollama or settings.tutor != "ollama":
        return baseline

    prop_label = _PROPERTY_LABELS[prop]
    hist_lines = [
        f"- {h.property}: level {h.level} -> rated {h.rating}/5 -> adjusted to {h.applied_level}"
        for h in history[-6:]
    ]
    prompt = (
        "You help neurodivergent (including autism, ADHD, dyslexia, and low-vision) students "
        "find their exact visual comfort sweet spot.\n"
        f"Property being tuned: {prop_label} (scale 1..5).\n"
        "Levels meaning:\n"
        "- text: 1=compact, 2=standard, 3=medium-large, 4=large, 5=extra-large\n"
        "- highlight: 1=minimal tint, 2=pastel, 3=warm sand, 4=clear amber, 5=bold outline\n"
        "- contrast: 1=soft low glare, 2=calm paper, 3=crisp, 4=strong, 5=maximum B/W\n\n"
        f"Learner profile pathways: {', '.join(pathways) or 'standard'}\n"
        f"Current {prop} level: {current_level}/5\n"
        f"Student comfort rating (1=very uncomfortable, 5=just right): {rating}/5\n"
        f"Preferred direction: {preferred_direction or 'none'}\n"
        f"Recent rating history:\n{chr(10).join(hist_lines) if hist_lines else 'none'}\n\n"
        "Return strict JSON choosing new_level (1..5, different from current_level), "
        "direction (-1 or 1), settled=false, and a calm 1-sentence reason."
    )
    payload = {
        "model": settings.ollama_model,
        "stream": False,
        "think": False,
        "keep_alive": settings.ollama_keep_alive,
        "format": _TUNE_SCHEMA,
        "options": {"num_ctx": 2048, "num_predict": 140, "temperature": 0.1},
        "messages": [{"role": "user", "content": prompt}],
    }
    try:
        code, data = await asyncio.to_thread(
            _http_json,
            settings.ollama_base_url,
            "POST",
            "/api/chat",
            payload,
            min(settings.ollama_timeout_seconds, 12.0),
        )
        if code < 400:
            msg = data.get("message")
            raw = msg.get("content") if isinstance(msg, dict) else None
            if isinstance(raw, str) and raw.strip():
                cleaned = _CODE_FENCE.sub("", raw.strip())
                parsed = _OllamaTunePick.model_validate(json.loads(cleaned))
                new_level = max(1, min(5, int(parsed.new_level)))
                if new_level == current_level:
                    new_level = baseline.new_level
                return AdaptiveTuneResponse(
                    property=prop,
                    new_level=new_level,
                    direction=parsed.direction,
                    settled=bool(parsed.settled and rating >= 4),
                    reason=parsed.reason.strip() or baseline.reason,
                    origin="local-ai",
                )
    except (TutorUnavailableError, ValidationError, json.JSONDecodeError, ValueError, OSError):
        log.debug("Adaptive tuning falling back to profile rule", exc_info=True)

    return baseline
