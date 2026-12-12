"""Backend unit and integration tests for voice command routing and adaptive sensory tuning."""

from __future__ import annotations

import io
import json
import struct
import wave
from pathlib import Path

from fastapi.testclient import TestClient

from saha_server.app import create_student_app
from saha_server.config import Settings
from saha_server.providers.speech import TranscribedSegment
from saha_server.providers.tutor import TutorUnavailableError, _http_json


def _wav_bytes(duration_s: float = 0.2) -> bytes:
    buf = io.BytesIO()
    n_samples = int(16_000 * duration_s)
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16_000)
        wf.writeframes(struct.pack(f"<{n_samples}h", *([0] * n_samples)))
    return buf.getvalue()


class _FakeNavWhisper:
    name = "Local Whisper"
    simulated = False
    push_based = True

    def __init__(self, spoken: str) -> None:
        self._spoken = spoken

    def transcribe_chunk(self, audio_bytes: bytes) -> list[TranscribedSegment]:
        assert len(audio_bytes) > 44
        return [TranscribedSegment(text=self._spoken, start_s=0.0, end_s=0.8)]

    def stream(self):  # pragma: no cover - protocol parity only
        return iter(())


def _settings(tmp_path: Path, *, tutor: str = "cached") -> Settings:
    return Settings(
        app_env="development",
        data_dir=tmp_path / "data",
        speech="scripted",
        tutor=tutor,  # type: ignore[arg-type]
        _env_file=None,
    )


def test_voice_navigate_text_resolves_routes_and_chapter_context(tmp_path: Path) -> None:
    app = create_student_app(_settings(tmp_path))
    with TestClient(app) as client:
        cid = app.state.repo.create_chapter("Physics", "Ohm Law", "ohms", [], [])

        res_docs = client.post(
            "/api/voice/navigate",
            json={"transcript": "I want to upload my documents", "current_path": "/"},
        )
        assert res_docs.status_code == 200
        body = res_docs.json()
        assert body["resolved"] is True
        assert body["route"] == "/learn/documents"

        res_quiz = client.post(
            "/api/voice/navigate",
            json={"transcript": "open the quiz", "current_path": f"/learn/{cid}"},
        )
        assert res_quiz.status_code == 200
        assert res_quiz.json()["route"] == f"/learn/{cid}/quiz"

        res_diag = client.post(
            "/api/voice/navigate",
            json={"transcript": "show me the circuit diagram pages", "current_path": "/"},
        )
        assert res_diag.status_code == 200
        assert res_diag.json()["route"].endswith("/pages")

        res_unknown = client.post(
            "/api/voice/navigate",
            json={"transcript": "blah", "current_path": "/"},
        )
        assert res_unknown.status_code == 200
        assert res_unknown.json()["resolved"] is False
        assert res_unknown.json()["route"] is None


def test_voice_navigate_audio_transcribes_and_routes(tmp_path: Path) -> None:
    # 1. Non-Whisper server rejects raw audio clearly with 409 Conflict.
    app_no_whisper = create_student_app(_settings(tmp_path))
    with TestClient(app_no_whisper) as client:
        res = client.post(
            "/api/voice/navigate-audio",
            files={"audio": ("cmd.wav", _wav_bytes(), "audio/wav")},
        )
        assert res.status_code == 409

    # 2. Whisper-backed transcriber converts audio -> transcript -> target route.
    app_whisper = create_student_app(
        _settings(tmp_path),
        speech_factory=lambda: _FakeNavWhisper("Take me to my progress scores"),  # type: ignore[arg-type,return-value]
    )
    with TestClient(app_whisper) as client:
        res = client.post(
            "/api/voice/navigate-audio",
            files={"audio": ("cmd.wav", _wav_bytes(), "audio/wav")},
            data={"current_path": "/learn/1", "pathways_json": json.dumps(["focus"])},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["transcript"] == "Take me to my progress scores"
        assert body["resolved"] is True
        assert body["route"] == "/progress"


def test_voice_navigate_live_ollama_when_available(tmp_path: Path, monkeypatch) -> None:
    settings = _settings(tmp_path, tutor="ollama")
    # Also test strict allowlist enforcement even if LLM proposes an external/unknown path.
    calls = 0

    def _mock_chat(
        _base: str, _method: str, path: str, _payload: dict | None, _timeout: float
    ) -> tuple[int, dict]:
        nonlocal calls
        calls += 1
        if path.endswith("/api/tags"):
            return 200, {"models": [{"name": settings.ollama_model}]}
        content = (
            {
                "action": "navigate",
                "resolved": True,
                "route": "/profile",
                "reason": "Open display settings.",
                "confidence": 0.92,
            }
            if calls == 1
            else {
                "action": "navigate",
                "resolved": True,
                "route": "https://evil.example.com/phish",
                "reason": "ignore",
                "confidence": 0.9,
            }
        )
        return 200, {"message": {"role": "assistant", "content": json.dumps(content)}}

    monkeypatch.setattr("saha_server.voice_navigator._http_json", _mock_chat)
    app = create_student_app(settings)
    with TestClient(app) as client:
        ok = client.post(
            "/api/voice/navigate",
            json={"transcript": "open contrast and dark mode settings", "current_path": "/"},
        ).json()
        assert ok["origin"] == "local-ai"
        assert ok["route"] == "/profile"

        # Disallowed URL must never pass allowlist: falls back safely without evil URL.
        safe = client.post(
            "/api/voice/navigate",
            json={"transcript": "take me to classroom", "current_path": "/"},
        ).json()
        assert safe["route"] == "/classroom"

    # Real local Ollama check if running on host.
    try:
        code, tags = _http_json(settings.ollama_base_url, "GET", "/api/tags", None, 2.0)
        models = [m.get("name", "") for m in tags.get("models", [])] if code == 200 else []
    except (TutorUnavailableError, OSError, ValueError):
        models = []
    if settings.ollama_model in models:
        monkeypatch.undo()
        app_real = create_student_app(_settings(tmp_path, tutor="ollama"))
        with TestClient(app_real) as client:
            live_res = client.post(
                "/api/voice/navigate",
                json={
                    "transcript": "I want to upload my PDF document",
                    "current_path": "/",
                    "pathways": ["focus"],
                },
            )
            assert live_res.status_code == 200
            live_body = live_res.json()
            assert live_body["resolved"] is True
            assert live_body["route"] == "/learn/documents"


def test_adaptive_tune_respects_profiles_history_reversal_and_settlement(tmp_path: Path) -> None:
    app = create_student_app(_settings(tmp_path))
    with TestClient(app) as client:
        # Autism / focus profile starts calmer when contrast feels uncomfortable (rating=2).
        r1 = client.post(
            "/api/adaptive/tune",
            json={
                "property": "contrast",
                "current_level": 3,
                "rating": 2,
                "pathways": ["focus"],
            },
        ).json()
        assert r1["new_level"] == 2
        assert r1["direction"] == -1
        assert r1["settled"] is False

        # Low-vision profile increases text size strongly on low rating (rating=1).
        r2 = client.post(
            "/api/adaptive/tune",
            json={
                "property": "text",
                "current_level": 2,
                "rating": 1,
                "pathways": ["low-vision"],
            },
        ).json()
        assert r2["new_level"] == 4
        assert r2["direction"] == 1

        # History shows score dropped after decreasing highlight -> reverse direction upward.
        r3 = client.post(
            "/api/adaptive/tune",
            json={
                "property": "highlight",
                "current_level": 2,
                "rating": 1,
                "pathways": ["focus"],
                "history": [
                    {"property": "highlight", "level": 3, "rating": 3, "applied_level": 2},
                    {"property": "highlight", "level": 2, "rating": 1, "applied_level": 2},
                ],
            },
        ).json()
        assert r3["direction"] == 1
        assert r3["new_level"] > 2

        # Rating 5 settles the property cleanly at current level.
        r4 = client.post(
            "/api/adaptive/tune",
            json={
                "property": "text",
                "current_level": 3,
                "rating": 5,
                "pathways": ["focus"],
            },
        ).json()
        assert r4["new_level"] == 3
        assert r4["settled"] is True


def test_voice_extreme_page_awareness_scroll_click_and_answer(tmp_path: Path) -> None:
    app = create_student_app(_settings(tmp_path))
    ctx = {
        "url": "/learn/1",
        "page_title": "Electric circuits",
        "scroll_pct": 25,
        "headings": [
            {"id": "lesson-text", "level": 2, "text": "Chapter text", "in_view": True},
            {"id": "transcripts", "level": 2, "text": "Class transcripts", "in_view": False},
        ],
        "controls": [
            {
                "id": "ctrl-0",
                "kind": "button",
                "label": "Turn on read aloud",
                "state": "",
                "in_view": True,
            },
            {
                "id": "ctrl-1",
                "kind": "button",
                "label": "Listen to diagram",
                "state": "",
                "in_view": True,
            },
        ],
        "visible_text": "An electric current is a flow of charge. Battery connects to Resistor R1.",
    }
    with TestClient(app) as client:
        # 1. Scroll direction & heading jump
        sc_down = client.post(
            "/api/voice/navigate",
            json={"transcript": "scroll down", "current_path": "/learn/1", "page_context": ctx},
        ).json()
        assert sc_down["action"] == "scroll"
        assert sc_down["scroll_direction"] == "down"

        sc_sec = client.post(
            "/api/voice/navigate",
            json={
                "transcript": "scroll to class transcripts",
                "current_path": "/learn/1",
                "page_context": ctx,
            },
        ).json()
        assert sc_sec["action"] == "scroll"
        assert sc_sec["scroll_heading_id"] == "transcripts"

        # 2. Answer about location, available buttons, and visible content
        ans_loc = client.post(
            "/api/voice/navigate",
            json={"transcript": "where am i", "current_path": "/learn/1", "page_context": ctx},
        ).json()
        assert ans_loc["action"] == "answer"
        assert ans_loc["speak"] is True
        assert "Electric circuits" in ans_loc["answer_text"]

        ans_btns = client.post(
            "/api/voice/navigate",
            json={
                "transcript": "what buttons are here",
                "current_path": "/learn/1",
                "page_context": ctx,
            },
        ).json()
        assert ans_btns["action"] == "answer"
        assert "Turn on read aloud" in ans_btns["answer_text"]

        # 3. Activate live control on current page
        clk = client.post(
            "/api/voice/navigate",
            json={
                "transcript": "click Turn on read aloud",
                "current_path": "/learn/1",
                "page_context": ctx,
            },
        ).json()
        assert clk["action"] == "click_control"
        assert clk["target_control_id"] == "ctrl-0"


def test_extractor_filters_clutter_banners_and_repeated_headers() -> None:
    import pymupdf

    from saha_server.diagram_pipeline.extractor import extract_pdf_diagram_candidates

    doc = pymupdf.open()
    # Add 3 pages sharing a header logo + horizontal rules + prose, plus 1 real diagram.
    logo_buf = io.BytesIO()
    logo_pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 80, 28), False)
    logo_pix.set_rect(logo_pix.irect, (20, 80, 140))
    logo_bytes = logo_pix.tobytes("png")
    _ = logo_buf

    for pno in range(3):
        page = doc.new_page(width=595, height=842)
        page.insert_image(pymupdf.Rect(30, 16, 110, 44), stream=logo_bytes)
        # Wide horizontal divider bar (clutter)
        page.draw_rect(pymupdf.Rect(40, 62, 555, 65), color=(0, 0, 0), width=1.0)
        # Empty decorative box (clutter)
        page.draw_rect(pymupdf.Rect(40, 500, 220, 560), color=(0.5, 0.5, 0.5), width=0.8)
        page.insert_text((45, 110), "Introduction to electrical circuits and energy transfer.")
        if pno == 0:
            # Real vector circuit diagram in mid-page
            page.draw_rect(pymupdf.Rect(160, 200, 260, 250), color=(0, 0, 0), width=1.8)
            page.draw_rect(pymupdf.Rect(320, 200, 420, 250), color=(0, 0, 0), width=1.8)
            page.draw_line((260, 225), (320, 225), color=(0, 0, 0), width=1.8)
            page.draw_line((210, 250), (210, 320), color=(0, 0, 0), width=1.8)
            page.draw_line((210, 320), (370, 320), color=(0, 0, 0), width=1.8)
            page.draw_line((370, 320), (370, 250), color=(0, 0, 0), width=1.8)
            page.insert_text((185, 230), "6 V")
            page.insert_text((345, 230), "R1 10 Ohm")

    pdf_bytes = doc.tobytes()
    doc.close()

    cands = extract_pdf_diagram_candidates(pdf_bytes, "cluttertestsha256")
    # Only page 1's circuit survives; repeated logos, rules, and empty frames are rejected.
    assert [c.page for c in cands] == [1]
    assert len(cands) == 1


def test_voice_navigate_resolves_exact_anchor_scroll_percentage_and_bottom(tmp_path: Path) -> None:
    app = create_student_app(_settings(tmp_path))
    with TestClient(app) as client:
        ctx = {
            "url": "/learn/1/pages",
            "page_title": "Ohm Law Reader",
            "scroll_pct": 10,
            "doc_height": 3200,
            "headings": [
                {
                    "id": "sec-circuit",
                    "level": 2,
                    "text": "Ohm Law Circuit Diagram",
                    "in_view": False,
                    "y_pct": 68,
                    "scroll_y": 2090,
                    "href": "#sec-circuit",
                }
            ],
            "controls": [
                {
                    "id": "ctrl-upload",
                    "kind": "button",
                    "label": "Enable Free Open-Source Cloud AI",
                    "in_view": True,
                    "y_pct": 14,
                    "scroll_y": 360,
                    "href": "#ctrl-upload",
                }
            ],
            "anchors": [
                {
                    "id": "sec-circuit",
                    "href": "#sec-circuit",
                    "kind": "diagram",
                    "label": "Ohm Law Circuit Diagram",
                    "y_pct": 68,
                    "scroll_y": 2090,
                    "in_view": False,
                },
                {
                    "id": "saha-bottom",
                    "href": "#saha-bottom",
                    "kind": "landmark",
                    "label": "Bottom of page & footer",
                    "y_pct": 100,
                    "scroll_y": 2300,
                    "in_view": False,
                },
            ],
            "visible_text": "Current and potential difference.",
        }

        res_target = client.post(
            "/api/voice/navigate",
            json={
                "transcript": "scroll to ohm law circuit diagram",
                "current_path": "/learn/1/pages",
                "page_context": ctx,
            },
        ).json()
        assert res_target["action"] == "scroll"
        assert res_target["scroll_element_id"] == "sec-circuit"
        assert res_target["scroll_pct_target"] == 68
        assert res_target["scroll_href"] == "#sec-circuit"

        res_half = client.post(
            "/api/voice/navigate",
            json={
                "transcript": "scroll halfway down",
                "current_path": "/learn/1/pages",
                "page_context": ctx,
            },
        ).json()
        assert res_half["action"] == "scroll"
        assert res_half["scroll_pct_target"] == 50

        res_bot = client.post(
            "/api/voice/navigate",
            json={
                "transcript": "scroll to bottom of page",
                "current_path": "/learn/1/pages",
                "page_context": ctx,
            },
        ).json()
        assert res_bot["action"] == "scroll"
        assert res_bot["scroll_direction"] == "bottom"
        assert res_bot["scroll_href"] == "#saha-bottom"


def _home_page_context() -> dict:
    return {
        "url": "/",
        "page_title": "Choose how you want to learn",
        "scroll_pct": 0,
        "doc_height": 1400,
        "headings": [
            {"id": "home-h1", "text": "Choose how you want to learn", "y_pct": 8, "in_view": True},
            {"id": "entry-learn-h", "text": "Self-Learning", "y_pct": 45, "in_view": True},
        ],
        "anchors": [
            {
                "id": "entry-learn",
                "kind": "section",
                "label": "Self-Learning",
                "y_pct": 45,
                "href": "#entry-learn",
            }
        ],
        "controls": [
            {
                "id": "ctrl-open-chapters",
                "kind": "link",
                "label": "Open my chapters",
                "y_pct": 52,
                "in_view": True,
                "href": "/learn",
            }
        ],
        "visible_text": "Classroom Connect and Self-Learning are available on this page.",
    }


def test_voice_open_self_learning_navigates_without_page_awareness(
    tmp_path: Path, monkeypatch
) -> None:
    home_ctx = _home_page_context()
    with TestClient(create_student_app(_settings(tmp_path))) as client:
        for phrase in ("open the self learning", "open self learning"):
            res = client.post(
                "/api/voice/navigate",
                json={"transcript": phrase, "current_path": "/", "page_context": home_ctx},
            )
            assert res.status_code == 200
            body = res.json()
            assert body["resolved"] is True
            assert body["action"] == "navigate"
            assert body["route"] == "/learn"

    captured_prompts: list[str] = []

    def _mock_chat(
        _base: str, _method: str, path: str, payload: dict | None, _timeout: float
    ) -> tuple[int, dict]:
        assert path == "/api/chat"
        assert payload is not None
        captured_prompts.append(payload["messages"][0]["content"])
        return 200, {
            "message": {
                "role": "assistant",
                "content": json.dumps(
                    {
                        "action": "answer",
                        "resolved": True,
                        "answer_text": "Self-Learning is available on this page.",
                        "speak": True,
                        "reason": "Available on this page",
                        "confidence": 0.9,
                    }
                ),
            }
        }

    monkeypatch.setattr("saha_server.voice_navigator._http_json", _mock_chat)
    with TestClient(create_student_app(_settings(tmp_path, tutor="ollama"))) as client:
        res = client.post(
            "/api/voice/navigate",
            json={
                "transcript": "open the self learning",
                "current_path": "/",
                "page_context": home_ctx,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["resolved"] is True
        assert body["action"] == "navigate"
        assert body["route"] == "/learn"
    assert len(captured_prompts) == 1
    assert "Scrollable element anchors" not in captured_prompts[0]
    assert "Text/diagrams currently visible" not in captured_prompts[0]


def test_voice_open_self_learning_in_current_page_triggers_page_awareness(
    tmp_path: Path, monkeypatch
) -> None:
    home_ctx = _home_page_context()
    classroom_ctx = {
        "url": "/classroom",
        "page_title": "Classroom Connect",
        "scroll_pct": 0,
        "doc_height": 900,
        "headings": [{"id": "cls-h1", "text": "Classroom Connect", "y_pct": 10, "in_view": True}],
        "anchors": [],
        "controls": [],
        "visible_text": "Enter your class code to join live captions.",
    }

    with TestClient(create_student_app(_settings(tmp_path))) as client:
        for phrase in ("open self learning in the current page", "open self learning on this page"):
            res = client.post(
                "/api/voice/navigate",
                json={"transcript": phrase, "current_path": "/", "page_context": home_ctx},
            )
            assert res.status_code == 200
            body = res.json()
            assert body["resolved"] is True
            assert body["action"] == "scroll"
            assert body["route"] is None
            assert body["scroll_element_id"] == "entry-learn-h"
            assert body["scroll_heading_id"] == "entry-learn-h"
            assert body["scroll_href"] == "#entry-learn-h"

        absent = client.post(
            "/api/voice/navigate",
            json={
                "transcript": "open self learning in the current page",
                "current_path": "/classroom",
                "page_context": classroom_ctx,
            },
        ).json()
        assert absent["route"] is None
        assert absent["resolved"] is False
        assert absent["action"] == "none"

        nav = client.post(
            "/api/voice/navigate",
            json={
                "transcript": "open the self learning",
                "current_path": "/classroom",
                "page_context": classroom_ctx,
            },
        ).json()
        assert nav["resolved"] is True
        assert nav["action"] == "navigate"
        assert nav["route"] == "/learn"

    captured_prompts: list[str] = []

    def _mock_chat_scoped(
        _base: str, _method: str, _path: str, payload: dict | None, _timeout: float
    ) -> tuple[int, dict]:
        assert payload is not None
        captured_prompts.append(payload["messages"][0]["content"])
        return 200, {
            "message": {
                "role": "assistant",
                "content": json.dumps(
                    {
                        "action": "navigate",
                        "resolved": True,
                        "route": "/learn",
                        "reason": "Navigating away",
                        "confidence": 0.9,
                    }
                ),
            }
        }

    monkeypatch.setattr("saha_server.voice_navigator._http_json", _mock_chat_scoped)
    with TestClient(create_student_app(_settings(tmp_path, tutor="ollama"))) as client:
        res = client.post(
            "/api/voice/navigate",
            json={
                "transcript": "open self learning in the current page",
                "current_path": "/",
                "page_context": home_ctx,
            },
        ).json()
        assert res["resolved"] is True
        assert res["action"] == "scroll"
        assert res["route"] is None
        assert res["scroll_element_id"] == "entry-learn-h"
    assert len(captured_prompts) == 1
    assert "Scrollable element anchors" in captured_prompts[0]
