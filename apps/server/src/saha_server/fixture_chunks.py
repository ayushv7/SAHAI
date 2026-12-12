"""The sample chapter's chunks, numbered the way the server stores them for a fresh database."""

from typing import Any

from saha_server.chunking import chunk_notes, chunk_pages
from saha_server.config import REPO_ROOT
from saha_server.pdf import extract_pages

CHAPTER_DIR = REPO_ROOT / "fixtures" / "chapter"


def sample_chapter_chunks() -> list[dict[str, Any]]:
    pages = extract_pages((CHAPTER_DIR / "electric-circuits.pdf").read_bytes())
    notes = (CHAPTER_DIR / "electric-circuits-notes.md").read_text(encoding="utf-8")
    chunks = [("pdf", c) for c in chunk_pages(pages)] + [("notes", c) for c in chunk_notes(notes)]
    return [
        {"id": number, "source": source, "page": chunk.page, "text": chunk.text}
        for number, (source, chunk) in enumerate(chunks, start=1)
    ]
