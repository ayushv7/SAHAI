"""Extreme page-aware local AI voice controller for SAHA.

Understands the live page's URL, heading title, scroll position, rendered sections, visible
text/diagram excerpts, and interactive controls/buttons, alongside all allowlisted app routes.
Can navigate, click live on-page buttons/tabs/controls, scroll pages or jump to sections, adjust
display/sensory settings, or answer questions directly about what is on the screen.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ValidationError

from saha_server.config import Settings
from saha_server.providers.tutor import TutorUnavailableError, _http_json
from saha_server.repository import Repository
from saha_server.schemas import VoiceNavigateResponse, VoicePageContext

log = logging.getLogger(__name__)

_TOKEN_RE = re.compile(r"[a-z0-9]+")
_CODE_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)
_CHAPTER_PATH_RE = re.compile(r"^/learn/(\d+)(?:/(quiz|pages|diagram))?")
_PCT_RE = re.compile(r"\b(\d{1,3})\s*(?:%|percent)\b")
_CURRENT_PAGE_SCOPE_RE = re.compile(
    r"\b(?:here\s+)?(?:in|on)\s+(?:the\s+)?(?:current|this)\s+(?:page|screen)\b",
    re.IGNORECASE,
)

_SCROLL_PHRASES = (
    "scroll",
    "page down",
    "page up",
    "go to top",
    "back to top",
    "top of page",
    "bottom of page",
    "end of page",
    "footer",
    "halfway",
    "middle of page",
    "middle of the page",
    "jump to",
    "move down",
    "move up",
    "find ",
    "scroll to",
)

_LOCATION_QUESTION_PHRASES = (
    "where am i",
    "what page is this",
    "which page",
    "what is the current page",
    "which is the current page",
    "tell me the current page",
    "what page am i on",
)

_CONTROLS_QUESTION_PHRASES = (
    "what buttons",
    "which buttons",
    "what controls",
    "what can i click",
    "what actions",
    "available options",
    "buttons are here",
)

_SUMMARY_QUESTION_PHRASES = (
    "what does this page say",
    "what is on this page",
    "what's on this page",
    "what is on the current page",
    "what's on the current page",
    "what does the current page say",
    "what am i reading",
    "what's on the screen",
    "what is on the screen",
    "summarize this",
    "explain what is on screen",
    "read what is here",
)

_CONTROL_ACTION_VERBS = ("click", "press", "tap", "select", "toggle", "check", "expand")

_STOPWORDS = frozenset(
    {
        "i",
        "want",
        "to",
        "do",
        "this",
        "go",
        "take",
        "me",
        "open",
        "show",
        "please",
        "the",
        "a",
        "an",
        "my",
        "on",
        "in",
        "at",
        "for",
        "of",
        "would",
        "like",
        "can",
        "you",
        "switch",
        "see",
        "read",
        "click",
        "press",
        "tap",
        "hit",
        "button",
        "page",
    }
)


@dataclass(frozen=True)
class NavTarget:
    route: str
    title: str
    description: str
    keywords: tuple[str, ...]


class _OllamaVoicePick(BaseModel):
    action: Literal["navigate", "click_control", "scroll", "answer", "adjust_setting", "none"] = (
        "none"
    )
    resolved: bool = True
    route: str | None = None
    target_control_id: str | None = None
    scroll_direction: Literal["down", "up", "top", "bottom"] | None = None
    scroll_heading_id: str | None = None
    scroll_element_id: str | None = None
    scroll_pct_target: int | None = None
    answer_text: str | None = None
    speak: bool = False
    reason: str = ""
    confidence: float = 0.85


_VOICE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "action": {
            "type": "string",
            "enum": ["navigate", "click_control", "scroll", "answer", "adjust_setting", "none"],
        },
        "resolved": {"type": "boolean"},
        "route": {"type": ["string", "null"]},
        "target_control_id": {"type": ["string", "null"]},
        "scroll_direction": {
            "type": ["string", "null"],
            "enum": ["down", "up", "top", "bottom", None],
        },
        "scroll_heading_id": {"type": ["string", "null"]},
        "scroll_element_id": {"type": ["string", "null"]},
        "scroll_pct_target": {"type": ["integer", "null"]},
        "answer_text": {"type": ["string", "null"]},
        "speak": {"type": "boolean"},
        "reason": {"type": "string"},
        "confidence": {"type": "number"},
    },
    "required": ["action", "resolved", "reason"],
    "additionalProperties": False,
}


def _tokens(text: str) -> set[str]:
    return {t for t in _TOKEN_RE.findall(text.lower()) if t not in _STOPWORDS and len(t) > 1}


def _raw_tokens(text: str) -> set[str]:
    return set(_TOKEN_RE.findall(text.lower()))


def _normalize_phrase(text: str) -> str:
    return " ".join(_TOKEN_RE.findall(text.lower()))


def _has_current_page_scope(transcript: str) -> bool:
    return bool(_CURRENT_PAGE_SCOPE_RE.search(transcript))


def _strip_current_page_scope(transcript: str) -> str:
    return " ".join(_CURRENT_PAGE_SCOPE_RE.sub(" ", transcript).split())


def _is_location_question(low: str) -> bool:
    return low in {"current page", "the current page", "this page"} or any(
        p in low for p in _LOCATION_QUESTION_PHRASES
    )


def _is_external_route_link(href: str | None, *, current_path: str) -> bool:
    if not href:
        return False
    cleaned = href.strip()
    if cleaned.startswith("#"):
        return False
    cur = current_path.split("#")[0].rstrip("/") or "/"
    target = cleaned.split("#")[0].rstrip("/") or "/"
    return target != cur


def _wants_page_awareness(transcript: str) -> tuple[bool, bool]:
    """Return ``(page_aware, has_page_scope)`` for a spoken voice request.

    Unqualified requests like ``"open the self learning"`` navigate to the matching route
    directly. Page awareness (inspecting current-page sections, anchors, controls, or visible
    text) only activates for explicit scroll/question/click commands or when the request is
    explicitly scoped with ``"in the current page"`` / ``"on this page"``.
    """
    low = " ".join(transcript.lower().split())
    has_scope = _has_current_page_scope(transcript)
    if has_scope:
        return True, True
    if any(k in low for k in _SCROLL_PHRASES) or _PCT_RE.search(low):
        return True, False
    if (
        _is_location_question(low)
        or any(p in low for p in _CONTROLS_QUESTION_PHRASES)
        or any(p in low for p in _SUMMARY_QUESTION_PHRASES)
    ):
        return True, False
    raw = _raw_tokens(low)
    if any(w in raw for w in _CONTROL_ACTION_VERBS):
        return True, False
    return False, False


def _collect_targets(
    repo: Repository,
    *,
    owner_hash: str | None,
    current_path: str,
) -> list[NavTarget]:
    targets: list[NavTarget] = [
        NavTarget("/", "Home", "Main welcome home page", ("home", "start", "landing", "main")),
        NavTarget(
            "/learn",
            "Self-Learning chapters",
            "Browse all available chapters and lessons",
            ("learn", "self learning", "chapters", "lessons", "study", "subjects"),
        ),
        NavTarget(
            "/learn/documents",
            "My documents (upload PDF/DOCX/image)",
            "Upload your own PDF, DOCX, photo, or notes to study privately",
            ("document", "documents", "upload", "pdf", "docx", "file", "files", "notes"),
        ),
        NavTarget(
            "/classroom",
            "Classroom",
            "Join a live classroom caption session",
            ("classroom", "class", "live", "session", "join", "captions"),
        ),
        NavTarget(
            "/pathways",
            "Learning pathways",
            "Explore sensory, focus, reading, low-vision, and non-visual pathways",
            ("pathway", "pathways", "autism", "adhd", "dyslexia", "focus", "sensory", "blind"),
        ),
        NavTarget(
            "/profile",
            "Your profile & display settings",
            "Adjust text size, contrast, highlights, spacing, theme, and speech settings",
            (
                "profile",
                "settings",
                "preferences",
                "contrast",
                "text size",
                "font",
                "theme",
                "dark",
                "highlight",
                "comfort",
            ),
        ),
        NavTarget(
            "/progress",
            "Progress",
            "See quiz mastery and learning progress",
            ("progress", "score", "scores", "mastery", "results", "grades"),
        ),
        NavTarget(
            "/accessibility",
            "Accessibility & privacy",
            "Keyboard shortcuts, screen-reader info, and offline privacy details",
            ("accessibility", "privacy", "shortcuts", "help", "screen reader"),
        ),
        NavTarget("/about", "About SAHA", "Project overview and offline design", ("about", "info")),
    ]

    seen_chapter_ids: set[int] = set()
    chapters = [*repo.list_chapters()]
    if owner_hash:
        for own in repo.owned_chapters(owner_hash):
            if own.id not in {c.id for c in chapters}:
                chapters.append(own)

    current_match = _CHAPTER_PATH_RE.match(current_path or "")
    current_chapter_id = int(current_match.group(1)) if current_match else None

    for ch in chapters[:15]:
        if ch.id in seen_chapter_ids:
            continue
        seen_chapter_ids.add(ch.id)
        title_kws = tuple(_tokens(f"{ch.title} {ch.subject}"))
        targets.append(
            NavTarget(
                f"/learn/{ch.id}",
                f"Chapter: {ch.title}",
                f"Read {ch.subject} lesson '{ch.title}'",
                ("chapter", "lesson", "read", *title_kws),
            )
        )
        targets.append(
            NavTarget(
                f"/learn/{ch.id}/quiz",
                f"Quiz: {ch.title}",
                f"Practice questions for {ch.title}",
                ("quiz", "test", "questions", "practice", *title_kws),
            )
        )
        targets.append(
            NavTarget(
                f"/learn/{ch.id}/pages",
                f"Document & diagrams: {ch.title}",
                f"Open original pages and diagram analysis for {ch.title}",
                ("diagram", "diagrams", "pages", "circuit", "figure", "scan", *title_kws),
            )
        )

    if current_chapter_id is not None and current_chapter_id not in seen_chapter_ids:
        targets.extend(
            [
                NavTarget(
                    f"/learn/{current_chapter_id}",
                    f"Current chapter (#{current_chapter_id})",
                    "Return to the active lesson view",
                    ("chapter", "lesson", "back", "text"),
                ),
                NavTarget(
                    f"/learn/{current_chapter_id}/quiz",
                    "Current chapter quiz",
                    "Take the quiz for the lesson you are reading",
                    ("quiz", "test", "practice", "questions"),
                ),
                NavTarget(
                    f"/learn/{current_chapter_id}/pages",
                    "Current chapter pages & diagrams",
                    "Open printed pages and diagrams for the active lesson",
                    ("diagram", "diagrams", "pages", "figure", "circuit"),
                ),
            ]
        )

    for sess in repo.list_sessions(status="live")[:5]:
        targets.append(
            NavTarget(
                f"/classroom/{sess.id}",
                f"Live class: {sess.chapter_title}",
                f"Join active live captions for {sess.chapter_title}",
                ("live", "join", "class", "classroom", *_tokens(sess.chapter_title)),
            )
        )

    return targets


def _detect_quick_setting(transcript: str) -> dict[str, str | int | bool] | None:
    low = transcript.lower()
    if any(w in low for w in ("bigger", "larger text", "increase text", "more large")):
        return {"textLevel": 4}
    if any(w in low for w in ("smaller text", "decrease text")):
        return {"textLevel": 2}
    if "high contrast" in low or "more contrast" in low:
        return {"contrastLevel": 5}
    if "calm contrast" in low or "less glare" in low or "softer" in low:
        return {"contrastLevel": 1}
    if "dark mode" in low or "dark theme" in low:
        return {"theme": "dark"}
    if "light mode" in low or "light theme" in low:
        return {"theme": "light"}
    if "wide spacing" in low or "wider spacing" in low:
        return {"spacing": "wide"}
    if "turn on read aloud" in low or "enable read aloud" in low:
        return {"readAloud": True}
    return None


@dataclass(frozen=True)
class _AnchorMatch:
    id: str
    href: str
    label: str
    y_pct: int
    is_heading: bool
    score: float


def _match_page_scroll_anchor(
    transcript: str,
    page_context: VoicePageContext,
) -> _AnchorMatch | None:
    """Rank every section, heading, diagram, and control on the page by query match."""
    scoped = _strip_current_page_scope(transcript)
    low = " ".join(scoped.lower().split())
    clean_query = re.sub(
        r"\b(scroll|jump|move|go|take me|bring me|find|locate|open|show me|show|to|"
        r"down|up|towards?|section|element|the)\b",
        " ",
        low,
    )
    clean_query = " ".join(clean_query.split())
    clean_norm = _normalize_phrase(clean_query)
    q_terms = _tokens(low) - {"scroll", "jump", "bottom", "top", "middle", "halfway", "find"}
    if not q_terms and len(clean_query) < 2:
        return None

    candidates: list[tuple[str, str, str, int, bool]] = []
    seen_ids: set[str] = set()
    for a in page_context.anchors:
        seen_ids.add(a.id)
        candidates.append((a.id, a.href or f"#{a.id}", a.label, a.y_pct, a.kind == "heading"))
    for h in page_context.headings:
        if h.id not in seen_ids:
            seen_ids.add(h.id)
            candidates.append((h.id, h.href or f"#{h.id}", h.text, h.y_pct, True))
    for c in page_context.controls:
        if c.id not in seen_ids:
            seen_ids.add(c.id)
            candidates.append((c.id, c.href or f"#{c.id}", c.label, c.y_pct, False))

    best: _AnchorMatch | None = None
    for cid, href, label, y_pct, is_heading in candidates:
        c_low = label.lower().strip()
        if not c_low:
            continue
        c_norm = _normalize_phrase(c_low)
        c_terms = _tokens(c_low) or _raw_tokens(c_low)
        if not c_terms:
            continue
        overlap = len(q_terms & c_terms)
        score = float(overlap)
        if clean_query and (
            clean_query in c_low
            or c_low in clean_query
            or (clean_norm and c_norm and (clean_norm in c_norm or c_norm in clean_norm))
        ):
            score += 3.2
        elif c_low in low:
            score += 3.0
        if overlap > 0:
            score += overlap / max(1, len(c_terms))
        if is_heading:
            score += 0.15
        if score > 0 and (best is None or score > best.score):
            best = _AnchorMatch(cid, href, label, y_pct, is_heading, score)
    return best


def _try_page_aware_fallback(
    transcript: str,
    page_context: VoicePageContext | None,
    *,
    current_path: str = "/",
    has_page_scope: bool = False,
) -> VoiceNavigateResponse | None:
    if page_context is None:
        if has_page_scope:
            return VoiceNavigateResponse(
                transcript=transcript,
                action="none",
                resolved=False,
                route=None,
                title="Not found on this page",
                reason="No current page details were available to inspect.",
                confidence=0.3,
                origin="deterministic-fallback",
            )
        return None
    low = " ".join(transcript.lower().split())
    scoped_text = _strip_current_page_scope(transcript)
    scoped_low = " ".join(scoped_text.lower().split())
    q_terms = _tokens(scoped_low)
    raw = _raw_tokens(scoped_low)

    # 1. Explicit page scroll, % scroll & section/element anchor jumps.
    wants_scroll = any(k in low for k in _SCROLL_PHRASES) or bool(_PCT_RE.search(low))
    anchor_hit = _match_page_scroll_anchor(transcript, page_context)
    if wants_scroll:
        pct_match = _PCT_RE.search(low)
        if pct_match:
            pct = max(0, min(100, int(pct_match.group(1))))
            return VoiceNavigateResponse(
                transcript=transcript,
                action="scroll",
                resolved=True,
                title=f"Scroll to {pct}%",
                reason=f"Scrolled to {pct}% down the page.",
                scroll_pct_target=pct,
                confidence=0.94,
                origin="deterministic-fallback",
            )
        if any(k in low for k in ("halfway", "middle of the page", "middle of page", "half way")):
            return VoiceNavigateResponse(
                transcript=transcript,
                action="scroll",
                resolved=True,
                title="Scroll halfway (50%)",
                reason="Scrolled halfway down the page (50%).",
                scroll_pct_target=50,
                confidence=0.94,
                origin="deterministic-fallback",
            )
        if any(k in low for k in ("top", "beginning", "start of page")) and (
            anchor_hit is None or anchor_hit.score < 3.0
        ):
            top_anchor = next((a for a in page_context.anchors if a.id == "saha-top"), None)
            return VoiceNavigateResponse(
                transcript=transcript,
                action="scroll",
                resolved=True,
                title="Scroll to top",
                reason="Scrolled to the top of the page (0%).",
                scroll_direction="top",
                scroll_element_id=top_anchor.id if top_anchor else None,
                scroll_pct_target=0,
                scroll_href=top_anchor.href if top_anchor else "#saha-top",
                confidence=0.96,
                origin="deterministic-fallback",
            )
        if any(k in low for k in ("bottom", "end of page", "footer", "very end")) and (
            anchor_hit is None or anchor_hit.score < 3.0 or "footer" in anchor_hit.label.lower()
        ):
            bot_anchor = next((a for a in page_context.anchors if a.id == "saha-bottom"), None)
            return VoiceNavigateResponse(
                transcript=transcript,
                action="scroll",
                resolved=True,
                title="Scroll to bottom",
                reason="Scrolled to the bottom of the page (100%).",
                scroll_direction="bottom",
                scroll_element_id=bot_anchor.id if bot_anchor else None,
                scroll_pct_target=100,
                scroll_href=bot_anchor.href if bot_anchor else "#saha-bottom",
                confidence=0.96,
                origin="deterministic-fallback",
            )
        if anchor_hit is not None and anchor_hit.score >= 1.5:
            return VoiceNavigateResponse(
                transcript=transcript,
                action="scroll",
                resolved=True,
                title=f"Scroll to {anchor_hit.label}",
                reason=(
                    f"Scrolled to '{anchor_hit.label}' ({anchor_hit.y_pct}% down, "
                    f"{anchor_hit.href})."
                ),
                scroll_heading_id=anchor_hit.id if anchor_hit.is_heading else None,
                scroll_element_id=anchor_hit.id,
                scroll_pct_target=anchor_hit.y_pct,
                scroll_href=anchor_hit.href,
                confidence=round(min(0.97, 0.72 + anchor_hit.score * 0.06), 2),
                origin="deterministic-fallback",
            )
        direction: Literal["down", "up"] = "up" if ("up" in raw and "down" not in raw) else "down"
        return VoiceNavigateResponse(
            transcript=transcript,
            action="scroll",
            resolved=True,
            title=f"Scroll {direction}",
            reason=f"Scrolled {direction} on this page.",
            scroll_direction=direction,
            confidence=0.92,
            origin="deterministic-fallback",
        )
    if (
        any(k in low for k in ("take me to", "go to", "show me"))
        and anchor_hit is not None
        and anchor_hit.score >= 3.5
    ):
        return VoiceNavigateResponse(
            transcript=transcript,
            action="scroll",
            resolved=True,
            title=f"Jump to {anchor_hit.label}",
            reason=(
                f"Scrolled to '{anchor_hit.label}' ({anchor_hit.y_pct}% down, {anchor_hit.href})."
            ),
            scroll_heading_id=anchor_hit.id if anchor_hit.is_heading else None,
            scroll_element_id=anchor_hit.id,
            scroll_pct_target=anchor_hit.y_pct,
            scroll_href=anchor_hit.href,
            confidence=0.9,
            origin="deterministic-fallback",
        )

    # 2. Questions about current location, visible buttons/controls, or visible page text.
    if _is_location_question(low):
        heading_names = ", ".join(h.text for h in page_context.headings[:5])
        ans = (
            f"You are on '{page_context.page_title or page_context.url}' "
            f"({page_context.scroll_pct}% scrolled)."
        )
        if heading_names:
            ans += f" Sections here: {heading_names}."
        return VoiceNavigateResponse(
            transcript=transcript,
            action="answer",
            resolved=True,
            title=page_context.page_title or "Current page",
            reason=ans,
            answer_text=ans,
            speak=True,
            confidence=0.94,
            origin="deterministic-fallback",
        )

    if any(p in low for p in _CONTROLS_QUESTION_PHRASES):
        labels = [c.label for c in page_context.controls[:10] if c.label]
        ans = (
            f"Available controls on this page: {', '.join(labels)}."
            if labels
            else "No interactive controls were detected in the main content area."
        )
        return VoiceNavigateResponse(
            transcript=transcript,
            action="answer",
            resolved=True,
            title="Controls on this page",
            reason=ans,
            answer_text=ans,
            speak=True,
            confidence=0.92,
            origin="deterministic-fallback",
        )

    if any(p in low for p in _SUMMARY_QUESTION_PHRASES):
        snippet = page_context.visible_text.strip()[:420]
        ans = (
            f"On '{page_context.page_title or 'this page'}': {snippet}"
            if snippet
            else f"You are viewing '{page_context.page_title or page_context.url}'."
        )
        return VoiceNavigateResponse(
            transcript=transcript,
            action="answer",
            resolved=True,
            title=page_context.page_title or "Screen summary",
            reason=ans,
            answer_text=ans,
            speak=True,
            confidence=0.88,
            origin="deterministic-fallback",
        )

    # 3. Direct interactive control matching on the current page.
    explicit_action = has_page_scope or any(w in raw for w in _CONTROL_ACTION_VERBS)
    best_ctrl = None
    best_ctrl_score = 0.0
    for ctrl in page_context.controls:
        if (
            has_page_scope
            and ctrl.kind == "link"
            and _is_external_route_link(ctrl.href, current_path=current_path)
        ):
            continue
        c_low = ctrl.label.lower().strip()
        if not c_low:
            continue
        c_terms = _tokens(ctrl.label)
        if not c_terms:
            c_terms = _raw_tokens(ctrl.label)
        if not c_terms:
            continue
        meaningful_hits = len(q_terms & c_terms)
        if q_terms and meaningful_hits == 0:
            continue
        overlap = meaningful_hits + len(raw & c_terms) * 0.4
        c_norm = _normalize_phrase(c_low)
        scoped_norm = _normalize_phrase(scoped_low)
        exact_phrase = (c_low in scoped_low) or (
            bool(c_norm) and bool(scoped_norm) and c_norm in scoped_norm
        )
        if exact_phrase:
            overlap += 4.0
        # Require strong overlap unless user explicitly used click/press verb or page scope.
        min_req = 1.6 if explicit_action else 2.4
        if overlap >= min_req and overlap > best_ctrl_score:
            best_ctrl_score = overlap
            best_ctrl = ctrl

    if best_ctrl is not None:
        return VoiceNavigateResponse(
            transcript=transcript,
            action="click_control",
            resolved=True,
            title=best_ctrl.label,
            reason=f"Activated '{best_ctrl.label}' on the current page.",
            target_control_id=best_ctrl.id,
            confidence=round(min(0.96, 0.65 + best_ctrl_score * 0.06), 2),
            origin="deterministic-fallback",
        )

    if has_page_scope:
        if anchor_hit is not None and anchor_hit.score >= 1.5:
            return VoiceNavigateResponse(
                transcript=transcript,
                action="scroll",
                resolved=True,
                title=f"Focus {anchor_hit.label}",
                reason=(
                    f"Focused '{anchor_hit.label}' on the current page "
                    f"({anchor_hit.y_pct}% down, {anchor_hit.href})."
                ),
                scroll_heading_id=anchor_hit.id if anchor_hit.is_heading else None,
                scroll_element_id=anchor_hit.id,
                scroll_pct_target=anchor_hit.y_pct,
                scroll_href=anchor_hit.href,
                confidence=round(min(0.97, 0.72 + anchor_hit.score * 0.06), 2),
                origin="deterministic-fallback",
            )
        target_hint = re.sub(r"\b(open|show|find|locate|the|in|on)\b", " ", scoped_low).strip()
        target_hint = " ".join(target_hint.split()) or scoped_text
        return VoiceNavigateResponse(
            transcript=transcript,
            action="none",
            resolved=False,
            route=None,
            title="Not found on this page",
            reason=(
                f"I couldn't find '{target_hint}' on "
                f"'{page_context.page_title or page_context.url or current_path}'."
            ),
            confidence=0.35,
            origin="deterministic-fallback",
        )

    return None


def _fallback_resolve(
    transcript: str,
    targets: list[NavTarget],
    *,
    current_path: str,
    page_context: VoicePageContext | None = None,
    allow_page_awareness: bool = True,
    has_page_scope: bool = False,
) -> VoiceNavigateResponse:
    if allow_page_awareness:
        page_hit = _try_page_aware_fallback(
            transcript,
            page_context,
            current_path=current_path,
            has_page_scope=has_page_scope,
        )
        if page_hit is not None:
            return page_hit

    setting_patch = _detect_quick_setting(transcript)
    low = transcript.lower().strip()
    q_terms = _tokens(low)

    current_match = _CHAPTER_PATH_RE.match(current_path or "")
    current_chapter_id = int(current_match.group(1)) if current_match else None

    if not q_terms and setting_patch is None:
        return VoiceNavigateResponse(
            transcript=transcript,
            action="none",
            resolved=False,
            route=None,
            title="No command matched",
            reason=(
                "Try saying 'scroll down', 'where am I', 'what buttons are here', "
                "or 'open my documents'."
            ),
            confidence=0.1,
            origin="deterministic-fallback",
        )

    best_score = 0.0
    best_target: NavTarget | None = None

    for t in targets:
        score = 0.0
        for kw in t.keywords:
            if " " in kw:
                if kw in low:
                    score += 3.5
            elif kw in q_terms:
                score += 1.8 if kw in {"chapter", "lesson", "read"} else 2.4

        if t.route.endswith("/quiz") and any(w in q_terms for w in ("quiz", "test", "questions")):
            score += 2.2
        if t.route.endswith("/pages") and any(
            w in q_terms for w in ("diagram", "diagrams", "pages", "circuit", "figure")
        ):
            score += 2.2

        if current_chapter_id is not None and f"/learn/{current_chapter_id}" in t.route:
            score += 0.9

        if score > best_score or (
            score == best_score
            and best_target is not None
            and len(t.route) > len(best_target.route)
        ):
            best_score = score
            best_target = t

    if best_target is not None and best_score >= 2.0:
        conf = round(min(0.95, 0.55 + best_score * 0.06), 2)
        return VoiceNavigateResponse(
            transcript=transcript,
            action="navigate",
            resolved=True,
            route=best_target.route,
            title=best_target.title,
            reason=f"Matched request '{transcript}' to {best_target.title}.",
            confidence=conf,
            origin="deterministic-fallback",
            setting_patch=setting_patch,
        )

    if setting_patch is not None:
        return VoiceNavigateResponse(
            transcript=transcript,
            action="adjust_setting",
            resolved=True,
            route=None,
            title="Updated display setting",
            reason="Applied your requested display adjustment on the current page.",
            confidence=0.88,
            origin="deterministic-fallback",
            setting_patch=setting_patch,
        )

    return VoiceNavigateResponse(
        transcript=transcript,
        action="none",
        resolved=False,
        route=None,
        title="Could not match command",
        reason=(
            "Try saying 'scroll down', 'click Turn on read aloud', 'where am I', "
            "'open my documents', or 'take a quiz'."
        ),
        confidence=0.25,
        origin="deterministic-fallback",
    )


async def resolve_voice_navigation(
    transcript: str,
    *,
    repo: Repository,
    settings: Settings,
    current_path: str = "/",
    owner_hash: str | None = None,
    pathways: list[str] | None = None,
    page_context: VoicePageContext | None = None,
    use_ollama: bool = True,
) -> VoiceNavigateResponse:
    """Resolve natural speech into a verified page action, answer, scroll, or navigation."""
    targets = _collect_targets(repo, owner_hash=owner_hash, current_path=current_path)
    by_route = {t.route: t for t in targets}
    setting_patch = _detect_quick_setting(transcript)
    page_aware, has_page_scope = _wants_page_awareness(transcript)

    valid_controls = (
        {c.id: c for c in page_context.controls} if (page_aware and page_context) else {}
    )
    valid_headings = (
        {h.id: h for h in page_context.headings} if (page_aware and page_context) else {}
    )
    valid_anchors = {a.id: a for a in page_context.anchors} if (page_aware and page_context) else {}

    if use_ollama and settings.tutor == "ollama":
        route_lines = "\n".join(f"- {t.route} | {t.title}" for t in targets[:30])
        cur_url = page_context.url if page_context else current_path
        ctx_parts: list[str] = [f"Current path: {cur_url}"]
        if page_aware and page_context:
            ctx_parts.append(
                f"Page heading (H1): {page_context.page_title or 'none'} "
                f"(scroll: {page_context.scroll_pct}%, doc_height: {page_context.doc_height}px)"
            )
            if page_context.anchors:
                a_str = "; ".join(
                    f'[#{a.id}] {a.kind}: "{a.label}" @ {a.y_pct}% down ({a.href})'
                    for a in page_context.anchors[:40]
                )
                ctx_parts.append(f"Scrollable element anchors (0%-100%): {a_str}")
            elif page_context.headings:
                h_str = "; ".join(
                    f"[#{h.id}] {h.text} @ {h.y_pct}% ({'visible' if h.in_view else 'offscreen'})"
                    for h in page_context.headings[:15]
                )
                ctx_parts.append(f"Sections on page: {h_str}")
            if page_context.controls:
                c_str = "; ".join(
                    f'[{c.id}] {c.kind}: "{c.label}" @ {c.y_pct}%'
                    f"{f' [{c.state}]' if c.state else ''} "
                    f"({'in view' if c.in_view else 'offscreen'})"
                    for c in page_context.controls[:35]
                )
                ctx_parts.append(f"Interactive buttons & controls on page: {c_str}")
            if page_context.visible_text:
                vis = page_context.visible_text[:1200]
                ctx_parts.append(f"Text/diagrams currently visible in viewport:\n{vis}")

        if not page_aware:
            scope_note = (
                "Pick action='navigate' with ONE exact route from Allowed routes "
                "(or action='adjust_setting' / action='none'). "
                "Do NOT use 'answer', 'scroll', or 'click_control'; the student wants to open "
                "that destination page.\n"
            )
        elif has_page_scope:
            scope_note = (
                "The student explicitly scoped this request to the CURRENT PAGE only. "
                "Pick action='scroll', 'click_control', 'answer', 'adjust_setting', or "
                "action='none' (resolved=false if absent here). "
                "Do NOT use action='navigate' to leave the current page.\n"
            )
        else:
            scope_note = ""

        prompt = (
            "You are SAHA's page-aware local assistant inside a student learning web app.\n"
            "You see the exact page context needed for this command and allowed app routes.\n\n"
            f"{scope_note}"
            "Pick ONE action in strict JSON:\n"
            "1) action='scroll': scroll directly to any section/diagram/button on this page. "
            "Set scroll_element_id to the exact anchor id (without '#') from anchors above, "
            "or set scroll_pct_target (0..100 integer) for percentage/middle/bottom jumps, "
            "or set scroll_direction='down'|'up'|'top'|'bottom'.\n"
            "2) action='click_control': click one interactive button/tab/checkbox/link on the "
            "current page by setting target_control_id to an exact [id] listed below.\n"
            "3) action='answer': answer a question about where the student is, what buttons exist, "
            "or what the visible page/diagram says, grounded ONLY in the context below. Set "
            "answer_text concisely and speak=true.\n"
            "4) action='adjust_setting': apply a visual/reading adjustment requested on-page.\n"
            "5) action='navigate': move to a different page by setting route to ONE exact path "
            "from Allowed routes.\n"
            "Never invent ids or routes.\n\n"
            f"Student profile pathways: {', '.join(pathways or []) or 'none'}\n"
            f"{chr(10).join(ctx_parts)}\n\n"
            f"Allowed routes:\n{route_lines}\n\n"
            f"Student spoken request: {transcript}"
        )
        payload = {
            "model": settings.ollama_model,
            "stream": False,
            "think": False,
            "keep_alive": settings.ollama_keep_alive,
            "format": _VOICE_SCHEMA,
            "options": {"num_ctx": 3072, "num_predict": 220, "temperature": 0.0},
            "messages": [{"role": "user", "content": prompt}],
        }
        try:
            code, data = await asyncio.to_thread(
                _http_json,
                settings.ollama_base_url,
                "POST",
                "/api/chat",
                payload,
                min(settings.ollama_timeout_seconds, 18.0),
            )
            if code < 400:
                msg = data.get("message")
                raw = msg.get("content") if isinstance(msg, dict) else None
                if isinstance(raw, str) and raw.strip():
                    cleaned = _CODE_FENCE.sub("", raw.strip())
                    parsed = _OllamaVoicePick.model_validate(json.loads(cleaned))
                    conf = round(max(0.0, min(1.0, float(parsed.confidence))), 2)

                    if (
                        page_aware
                        and parsed.action == "click_control"
                        and parsed.target_control_id
                        and parsed.target_control_id in valid_controls
                    ):
                        ctrl = valid_controls[parsed.target_control_id]
                        if not (
                            has_page_scope
                            and ctrl.kind == "link"
                            and _is_external_route_link(ctrl.href, current_path=cur_url)
                        ):
                            return VoiceNavigateResponse(
                                transcript=transcript,
                                action="click_control",
                                resolved=True,
                                title=ctrl.label,
                                reason=parsed.reason.strip() or f"Activated '{ctrl.label}'.",
                                target_control_id=ctrl.id,
                                confidence=conf,
                                origin="local-ai",
                                setting_patch=setting_patch,
                            )

                    if page_aware and parsed.action == "scroll":
                        raw_eid = (parsed.scroll_element_id or "").lstrip("#")
                        raw_hid = (parsed.scroll_heading_id or "").lstrip("#")
                        in_page = (
                            raw_eid in valid_anchors
                            or raw_eid in valid_controls
                            or raw_eid in valid_headings
                        )
                        eid: str | None = raw_eid if (raw_eid and in_page) else None
                        hid = (
                            raw_hid
                            if raw_hid in valid_headings
                            else (eid if eid in valid_headings else None)
                        )
                        if eid is None and hid is not None:
                            eid = hid
                        pct_t = (
                            max(0, min(100, int(parsed.scroll_pct_target)))
                            if parsed.scroll_pct_target is not None
                            else None
                        )
                        anchor_obj = valid_anchors.get(eid) if eid else None
                        ctrl_obj = valid_controls.get(eid) if eid else None
                        head_obj = valid_headings.get(hid) if hid else None
                        target_label = (
                            anchor_obj.label
                            if anchor_obj
                            else (
                                head_obj.text
                                if head_obj
                                else (ctrl_obj.label if ctrl_obj else None)
                            )
                        )
                        target_href = (
                            anchor_obj.href
                            if anchor_obj
                            else (
                                (head_obj.href or f"#{head_obj.id}")
                                if head_obj
                                else ((ctrl_obj.href or f"#{ctrl_obj.id}") if ctrl_obj else None)
                            )
                        )
                        if pct_t is None:
                            if anchor_obj:
                                pct_t = anchor_obj.y_pct
                            elif head_obj:
                                pct_t = head_obj.y_pct
                            elif ctrl_obj:
                                pct_t = ctrl_obj.y_pct
                        sdir = parsed.scroll_direction or (
                            "down" if eid is None and hid is None and pct_t is None else None
                        )
                        if eid or hid or pct_t is not None or sdir:
                            pct_lbl = (
                                f"Scroll to {pct_t}%" if pct_t is not None else f"Scroll {sdir}"
                            )
                            return VoiceNavigateResponse(
                                transcript=transcript,
                                action="scroll",
                                resolved=True,
                                title=(f"Scroll to {target_label}" if target_label else pct_lbl),
                                reason=parsed.reason.strip()
                                or (
                                    f"Scrolled to '{target_label}' ({pct_t}% down, {target_href})."
                                    if target_label and target_href
                                    else "Scrolled page as requested."
                                ),
                                scroll_direction=sdir,
                                scroll_heading_id=hid,
                                scroll_element_id=eid,
                                scroll_pct_target=pct_t,
                                scroll_href=target_href,
                                confidence=conf,
                                origin="local-ai",
                            )

                    if page_aware and parsed.action == "answer" and parsed.answer_text:
                        ans = " ".join(parsed.answer_text.split()).strip()
                        if ans:
                            return VoiceNavigateResponse(
                                transcript=transcript,
                                action="answer",
                                resolved=True,
                                title=page_context.page_title if page_context else "Page answer",
                                reason=ans,
                                answer_text=ans,
                                speak=True,
                                confidence=conf,
                                origin="local-ai",
                            )

                    if parsed.action == "adjust_setting" and setting_patch is not None:
                        return VoiceNavigateResponse(
                            transcript=transcript,
                            action="adjust_setting",
                            resolved=True,
                            title="Updated display setting",
                            reason=parsed.reason.strip() or "Updated display preference.",
                            confidence=conf,
                            origin="local-ai",
                            setting_patch=setting_patch,
                        )

                    picked = parsed.route.strip() if parsed.route else None
                    if (
                        not has_page_scope
                        and parsed.action == "navigate"
                        and picked
                        and picked in by_route
                    ):
                        target = by_route[picked]
                        return VoiceNavigateResponse(
                            transcript=transcript,
                            action="navigate",
                            resolved=True,
                            route=target.route,
                            title=target.title,
                            reason=parsed.reason.strip() or f"Taking you to {target.title}.",
                            confidence=conf,
                            origin="local-ai",
                            setting_patch=setting_patch,
                        )
        except (TutorUnavailableError, ValidationError, json.JSONDecodeError, ValueError, OSError):
            log.debug("Voice navigation falling back to deterministic matching", exc_info=True)

    return _fallback_resolve(
        transcript,
        targets,
        current_path=current_path,
        page_context=page_context,
        allow_page_awareness=page_aware,
        has_page_scope=has_page_scope,
    )
