"""Experimental sign view (Spec2 §0.4): gloss schema, fingerspelling fallback, teacher lexicon."""

import asyncio
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from saha_server.app import create_student_app, create_teacher_app
from saha_server.providers.sign import (
    SignGlossError,
    SignService,
    _ModelToken,
    parse_model_gloss,
    word_order_gloss,
)
from saha_server.schemas import SignLanguage
from tests.conftest import log_in_teacher, make_settings

MP4 = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 64


def test_gloss_schema_is_validated() -> None:
    tokens = parse_model_gloss('{"tokens": [{"gloss": "CURRENT", "fingerspell": false}]}')
    assert tokens[0].gloss == "CURRENT"
    for bad in [
        '{"tokens": []}',
        '{"tokens": [{"gloss": "lower case", "fingerspell": false}]}',
        '{"tokens": [{"gloss": "X", "fingerspell": "yes"}]}',
        "no json",
    ]:
        with pytest.raises(SignGlossError):
            parse_model_gloss(bad)


def test_unknown_words_are_fingerspelled_and_clips_used_when_verified() -> None:
    assert [t.gloss for t in word_order_gloss("Ohm's law: V = IR.")] == ["OHMS", "LAW", "V", "IR"]

    class Model:
        async def gloss(self, text: str, language: SignLanguage) -> list[_ModelToken]:
            assert language == "isl"
            assert text == "Current flows"
            return [
                _ModelToken(gloss="CURRENT", fingerspell=False),
                _ModelToken(gloss="FLOW", fingerspell=False),
            ]

    service = SignService(Model())
    clips = {"CURRENT": "/api/sign/clips/1"}
    result = asyncio.run(service.gloss("Current flows", "isl", clips))
    assert result.glossed_by == "local-model"
    assert [(t.gloss, t.fingerspell, t.clip_url) for t in result.tokens] == [
        ("CURRENT", False, "/api/sign/clips/1"),
        ("FLOW", True, None),  # the model's sign has no verified clip: fingerspell it
    ]

    class Broken:
        async def gloss(self, text: str, language: SignLanguage) -> list[_ModelToken]:
            raise SignGlossError(f"down for {language}: {text}")

    fallback = asyncio.run(SignService(Broken()).gloss("Current flows", "isl", {}))
    assert fallback.glossed_by == "word-order"
    assert all(t.fingerspell for t in fallback.tokens)


def test_lexicon_upload_is_teacher_protected_and_served_to_students(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw_teacher,
    ):
        form = {"language": "isl", "gloss": "current"}
        clip = {"clip": ("current.mp4", MP4, "video/mp4")}
        assert student.post("/api/teacher/sign-lexicon", data=form, files=clip).status_code == 404
        assert (
            raw_teacher.post("/api/teacher/sign-lexicon", data=form, files=clip).status_code == 401
        )
        teacher = log_in_teacher(raw_teacher)
        bad = teacher.post(
            "/api/teacher/sign-lexicon", data=form, files={"clip": ("x.mp4", b"not video")}
        )
        assert bad.status_code == 422
        saved = teacher.post("/api/teacher/sign-lexicon", data=form, files=clip)
        assert saved.status_code == 201, saved.text
        assert saved.json()["gloss"] == "CURRENT"

        assert [c["gloss"] for c in student.get("/api/sign/lexicon?language=isl").json()] == [
            "CURRENT"
        ]
        assert student.get(saved.json()["url"]).content == MP4
        gloss = student.post("/api/sign/gloss", json={"text": "Current flows."}).json()
        assert gloss["language"] == "isl"
        assert gloss["glossed_by"] == "word-order"  # TUTOR=cached: no model
        assert gloss["tokens"][0] == {
            "gloss": "CURRENT",
            "fingerspell": False,
            "clip_url": saved.json()["url"],
        }
        assert teacher.delete(f"/api/teacher/sign-lexicon/{saved.json()['id']}").status_code == 200
        assert student.get(saved.json()["url"]).status_code == 404
