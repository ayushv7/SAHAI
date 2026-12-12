"""Guards on the demo fixtures, which the web tests and the simulated tutor rely on."""

import json
import re

from saha_server.config import REPO_ROOT
from saha_server.fixture_chunks import sample_chapter_chunks
from saha_server.pdf import extract_pages
from saha_server.schemas import CachedAnswer

ANSWERS = REPO_ROOT / "fixtures/tutor/electric-circuits.json"
CHUNKS = REPO_ROOT / "fixtures/chapter/electric-circuits.chunks.json"
PDF = REPO_ROOT / "fixtures/chapter/electric-circuits.pdf"

STOP = set(
    "a an and are as at be by can do does for from how i if in into is it its of on or so that "
    "the their then there these this to was we what when where which who why will with you your "
    "too now must same because through not no longer".split()
)
# Words a rephrasing may add without adding facts.
CONNECTIVES = set(
    "pick choose read start keep write give join connect means moving equals times leaves "
    "reaches anywhere called".split()
)


def content_terms(text: str) -> set[str]:
    words = {w.removesuffix("'s") for w in re.findall(r"[a-z0-9']+", text.lower())}
    return {w.rstrip("s") for w in words if w not in STOP and w not in CONNECTIVES and len(w) > 1}


def test_chunks_fixture_is_current() -> None:
    assert json.loads(CHUNKS.read_text()) == sample_chapter_chunks(), (
        "Run: cd apps/server && uv run python scripts/export_fixture_chunks.py"
    )


def test_every_answer_mode_is_grounded_in_its_cited_pages() -> None:
    page_text = dict(enumerate(extract_pages(PDF.read_bytes()), start=1))
    for raw in json.loads(ANSWERS.read_text())["answers"]:
        answer = CachedAnswer.model_validate(raw)
        source = content_terms(" ".join(page_text[p] for p in answer.pages) + " " + answer.question)
        versions = {
            "standard": answer.answer,
            "simpler": answer.modes.simpler,
            "example": answer.modes.example,
            "steps": " ".join(answer.modes.steps) if answer.modes.steps else None,
        }
        for mode, text in versions.items():
            if text is None:
                continue
            terms = content_terms(text)
            unsupported = terms - source
            # Allow a little rewording, but most of what is said must appear on the cited pages.
            assert len(unsupported) <= max(2, len(terms) // 5), (
                f"{answer.id}/{mode} says things not on pages {answer.pages}: {sorted(unsupported)}"
            )
