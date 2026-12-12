"""Splits chapter text into retrieval-sized chunks.

Chunks do not overlap, so the chapter view can show them in order as the full text.
"""

import re
from dataclasses import dataclass

MAX_WORDS = 80

_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(])")
_PARAGRAPH_BREAK = re.compile(r"\n\s*\n")
_MARKDOWN_PREFIX = re.compile(r"^[ \t]{0,3}(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)", re.MULTILINE)


@dataclass(frozen=True)
class TextChunk:
    text: str
    page: int | None


def normalize(text: str) -> str:
    """Joins hyphenated line breaks and collapses whitespace."""
    text = re.sub(r"(\w)-\n(\w)", r"\1\2", text)
    return re.sub(r"\s+", " ", text).strip()


def _sentences(text: str) -> list[str]:
    return [s for s in _SENTENCE_END.split(normalize(text)) if s]


def _pack(sentences: list[str], max_words: int) -> list[str]:
    chunks: list[str] = []
    current: list[str] = []
    count = 0
    for sentence in sentences:
        words = sentence.split()
        # A single sentence longer than the limit is split on word boundaries.
        while len(words) > max_words:
            if current:
                chunks.append(" ".join(current))
                current, count = [], 0
            chunks.append(" ".join(words[:max_words]))
            words = words[max_words:]
        if count + len(words) > max_words and current:
            chunks.append(" ".join(current))
            current, count = [], 0
        if words:
            current.append(" ".join(words))
            count += len(words)
    if current:
        chunks.append(" ".join(current))
    return chunks


def chunk_pages(pages: list[str], max_words: int = MAX_WORDS) -> list[TextChunk]:
    """Chunks PDF pages; a chunk never spans two pages, so each keeps its page number."""
    return [
        TextChunk(text=chunk, page=number)
        for number, page in enumerate(pages, start=1)
        for chunk in _pack(_sentences(page), max_words)
    ]


def chunk_notes(text: str, max_words: int = MAX_WORDS) -> list[TextChunk]:
    """Chunks plain-text or Markdown notes, keeping paragraphs together where possible."""
    plain = _MARKDOWN_PREFIX.sub("", text)
    chunks: list[TextChunk] = []
    for paragraph in _PARAGRAPH_BREAK.split(plain):
        chunks.extend(TextChunk(text=c, page=None) for c in _pack(_sentences(paragraph), max_words))
    return chunks
