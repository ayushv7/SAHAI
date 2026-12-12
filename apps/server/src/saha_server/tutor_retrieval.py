"""Server-side chapter retrieval, grounding checks, and sentence-level citation validation.

Mirrors the browser MiniSearch / sentence-citation rules in apps/web/src/lib/tutor/ so
the backend always retrieves and validates passages from SQLite without trusting client metadata.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass

from saha_server.schemas import (
    AnswerMode,
    CachedAnswer,
    Chunk,
    TutorAnswerSentence,
    TutorAskResponse,
    TutorCitation,
    TutorRetrievalTrace,
    TutorRetrievedPassage,
)

PASSAGES_USED = 3
EVIDENCE_THRESHOLD = 0.6
CITE_THRESHOLD = 0.3
MATCH_THRESHOLD = 0.5
ANSWER_GROUNDING_THRESHOLD = 0.4

_STOP_WORDS = frozenset(
    [
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "can",
        "do",
        "does",
        "for",
        "from",
        "how",
        "i",
        "if",
        "in",
        "into",
        "is",
        "it",
        "its",
        "me",
        "of",
        "on",
        "or",
        "so",
        "tell",
        "that",
        "the",
        "their",
        "then",
        "there",
        "these",
        "this",
        "to",
        "was",
        "we",
        "what",
        "whats",
        "when",
        "where",
        "which",
        "who",
        "why",
        "will",
        "with",
        "you",
        "your",
        "mean",
        "means",
        "explain",
        "define",
        "state",
    ]
)
_INVARIANT = frozenset(
    [
        "series",
        "species",
        "physics",
        "mathematics",
        "economics",
        "always",
        "gas",
        "lens",
        "bus",
        "plus",
        "minus",
        "thus",
        "perhaps",
    ]
)
_TOKEN_SPLIT = re.compile(r"(?:[^\w'\u2019]|_)+")
_SENTENCE_BOUNDARY = re.compile(r'[.!?]+(?=\s+["\'(A-Z0-9])|[.!?]+\s*$')


@dataclass(frozen=True)
class SentenceSpan:
    text: str
    start: int
    end: int


@dataclass(frozen=True)
class RetrievalHit:
    chunk: Chunk
    score: float


def stem(term: str) -> str:
    if term in _INVARIANT:
        return term
    if len(term) > 4 and term.endswith("ies"):
        return f"{term[:-3]}y"
    if len(term) > 4 and term.endswith(("ches", "shes", "xes", "sses")):
        return term[:-2]
    if len(term) > 3 and term.endswith("s") and not term.endswith("ss"):
        return term[:-1]
    return term


def process_term(term: str) -> str | None:
    lower = term.lower()
    if lower.endswith(("'s", "\u2019s")):
        lower = lower[:-2]
    if not lower or lower in _STOP_WORDS:
        return None
    return stem(lower)


def terms(text: str) -> list[str]:
    out: list[str] = []
    for raw in _TOKEN_SPLIT.split(text):
        processed = process_term(raw)
        if processed is not None:
            out.append(processed)
    return out


def dice_terms(left: Sequence[str], right: Sequence[str]) -> float:
    a = set(left)
    b = set(right)
    if not a or not b:
        return 0.0
    shared = len(a & b)
    return (2.0 * shared) / (len(a) + len(b))


def sentence_spans(text: str) -> list[SentenceSpan]:
    """Sentence spans of `text`, with exact [start, end) offsets into the original string."""
    spans: list[SentenceSpan] = []
    start_from = 0

    def push(end: int) -> None:
        raw = text[start_from:end]
        lead = len(raw) - len(raw.lstrip())
        trimmed = raw.strip()
        if trimmed:
            s = start_from + lead
            spans.append(SentenceSpan(text=trimmed, start=s, end=s + len(trimmed)))

    for match in _SENTENCE_BOUNDARY.finditer(text):
        end = match.start() + len(match.group(0).rstrip())
        push(end)
        start_from = end
    push(len(text))
    return spans


def evidence_coverage(question: str, passages: Sequence[Chunk]) -> float:
    """Share of the question's key terms present in the retrieved passages (0-1)."""
    asked = set(terms(question))
    if not asked:
        return 0.0
    found = {t for passage in passages for t in terms(passage.text)}
    return len(asked & found) / len(asked)


def answer_grounding_ratio(answer_text: str, question: str, passages: Sequence[Chunk]) -> float:
    """Share of the answer's content terms grounded in the retrieved passages or question."""
    asked = set(terms(question))
    evidence = asked | {t for passage in passages for t in terms(passage.text)}
    answer_terms = set(terms(answer_text))
    if not answer_terms:
        return 0.0
    return len(answer_terms & evidence) / len(answer_terms)


def retrieve_passages(
    question: str,
    chunks: Sequence[Chunk],
    *,
    limit: int = PASSAGES_USED,
    passage_ids: Sequence[int] | None = None,
) -> list[RetrievalHit]:
    """BM25 retrieval over DB chunks. Optional passage_ids are validated against DB chunks."""
    if not chunks or limit <= 0:
        return []
    q_terms = list(dict.fromkeys(terms(question)))
    if not q_terms:
        return []

    doc_terms = [terms(c.text) for c in chunks]
    doc_freqs: Counter[str] = Counter()
    tfs: list[Counter[str]] = []
    for dt in doc_terms:
        counts = Counter(dt)
        tfs.append(counts)
        doc_freqs.update(counts.keys())

    n_docs = len(chunks)
    avg_dl = sum(len(dt) for dt in doc_terms) / n_docs if n_docs else 1.0
    if avg_dl == 0:
        avg_dl = 1.0
    k1 = 1.2
    b = 0.75

    def bm25_score(idx: int) -> float:
        tf = tfs[idx]
        dl = len(doc_terms[idx])
        score = 0.0
        for qt in q_terms:
            freq = tf.get(qt, 0)
            weight = 1.0
            matched_term = qt
            if freq == 0 and len(qt) > 4:
                for candidate in tf:
                    if candidate.startswith(qt):
                        freq = tf[candidate]
                        matched_term = candidate
                        weight = 0.8
                        break
            if freq == 0:
                continue
            df = doc_freqs[matched_term]
            idf = math.log(1.0 + (n_docs - df + 0.5) / (df + 0.5))
            denom = freq + k1 * (1.0 - b + b * (dl / avg_dl))
            score += weight * idf * (freq * (k1 + 1.0)) / denom
        return score

    scores = [bm25_score(i) for i in range(n_docs)]
    index_by_id = {c.id: i for i, c in enumerate(chunks)}

    # If the browser passed candidate passage IDs, keep only IDs belonging to this chapter that
    # genuinely match the question; otherwise fall back to full chapter retrieval.
    if passage_ids:
        validated_indices = [
            index_by_id[pid]
            for pid in dict.fromkeys(passage_ids)
            if pid in index_by_id and scores[index_by_id[pid]] > 0.0
        ]
        if validated_indices:
            validated_indices.sort(key=lambda idx: (-scores[idx], idx))
            return [
                RetrievalHit(chunk=chunks[idx], score=scores[idx])
                for idx in validated_indices[:limit]
            ]

    ranked = [i for i, sc in enumerate(scores) if sc > 0.0]
    ranked.sort(key=lambda idx: (-scores[idx], idx))
    return [RetrievalHit(chunk=chunks[idx], score=scores[idx]) for idx in ranked[:limit]]


def build_retrieval_trace(
    searched: int, hits: Sequence[RetrievalHit], cited_ids: set[int]
) -> TutorRetrievalTrace:
    top = hits[0].score if hits else 0.0
    return TutorRetrievalTrace(
        searched=searched,
        used=[
            TutorRetrievedPassage(
                chunk_id=h.chunk.id,
                source=h.chunk.source,
                page=h.chunk.page,
                text=h.chunk.text,
                relevance=(h.score / top) if top > 0 else 0.0,
                cited=h.chunk.id in cited_ids,
            )
            for h in hits
        ],
    )


def cite_sentence(sentence: str, candidates: Sequence[Chunk]) -> TutorCitation | None:
    """Finds the passage sentence span that best supports `sentence`."""
    wanted = terms(sentence)
    best_score = 0.0
    best_citation: TutorCitation | None = None
    for chunk in candidates:
        for span in sentence_spans(chunk.text):
            score = dice_terms(wanted, terms(span.text))
            if score > best_score:
                best_score = score
                best_citation = TutorCitation(
                    chunk_id=chunk.id,
                    source=chunk.source,
                    page=chunk.page,
                    start=span.start,
                    end=span.end,
                )
    return best_citation if best_citation is not None and best_score >= CITE_THRESHOLD else None


def _find_quote_span(chunk_text: str, quote: str) -> tuple[int, int] | None:
    cleaned = " ".join(quote.split()).strip()
    if len(cleaned) < 4:
        return None
    # PDF text breaks lines mid-sentence: any run of whitespace matches any other.
    pattern = r"\s+".join(re.escape(word) for word in cleaned.split(" "))
    found = re.search(pattern, chunk_text) or re.search(pattern, chunk_text, re.IGNORECASE)
    if found is None:
        return None
    idx, q_end = found.span()
    spans = sentence_spans(chunk_text)
    overlapping = [s for s in spans if s.start < q_end and s.end > idx]
    if len(overlapping) == 1:
        return overlapping[0].start, overlapping[0].end
    if overlapping:
        return overlapping[0].start, overlapping[-1].end
    return idx, q_end


def validate_model_citation(
    sentence_text: str,
    passage_id: int | None,
    quote: str,
    allowed_by_id: dict[int, Chunk],
) -> tuple[TutorCitation | None, bool]:
    """Validates a citation returned by the LLM against the retrieved DB chunks.

    Returns (validated_citation, invalid_reference_flag).
    """
    if passage_id is None or passage_id not in allowed_by_id:
        return (None, passage_id is not None)

    chunk = allowed_by_id[passage_id]
    sentence_terms = set(terms(sentence_text))
    chunk_terms = set(terms(chunk.text))

    quote_span = _find_quote_span(chunk.text, quote)
    if quote_span is not None:
        start, end = quote_span
        span_text = chunk.text[start:end]
        span_terms = set(terms(span_text))
        # Ensure the sentence is genuinely related to the cited passage/span, not paired with
        # an unrelated verbatim quote.
        if (
            not sentence_terms
            or (sentence_terms & span_terms)
            or len(sentence_terms & chunk_terms) >= 2
        ):
            return (
                TutorCitation(
                    chunk_id=chunk.id,
                    source=chunk.source,
                    page=chunk.page,
                    start=start,
                    end=end,
                ),
                False,
            )

    # A quote the passage does not contain is fabricated: never rescue it by word overlap.
    if quote.strip():
        return (None, False)
    # No quote given: term-overlap matching inside ONLY the cited DB passage.
    fallback = cite_sentence(sentence_text, [chunk])
    return (fallback, False)


def _cached_modes(answer: CachedAnswer) -> list[AnswerMode]:
    modes: list[AnswerMode] = ["standard"]
    if answer.modes.simpler:
        modes.append("simpler")
    if answer.modes.example:
        modes.append("example")
    if answer.modes.steps:
        modes.append("steps")
    return modes


def _cached_sentences(answer: CachedAnswer, mode: AnswerMode) -> list[str] | None:
    match mode:
        case "standard":
            return [s.text for s in sentence_spans(answer.answer)]
        case "simpler":
            return (
                [s.text for s in sentence_spans(answer.modes.simpler)]
                if answer.modes.simpler
                else None
            )
        case "example":
            return (
                [s.text for s in sentence_spans(answer.modes.example)]
                if answer.modes.example
                else None
            )
        case "steps":
            return list(answer.modes.steps) if answer.modes.steps else None


def match_cached_answer(question: str, answers: Sequence[CachedAnswer]) -> CachedAnswer | None:
    asked = terms(question)
    best_score = 0.0
    best_answer: CachedAnswer | None = None
    for answer in answers:
        for phrasing in [answer.question, *answer.variants]:
            score = dice_terms(asked, terms(phrasing))
            if score > best_score:
                best_score = score
                best_answer = answer
    return best_answer if best_answer is not None and best_score >= MATCH_THRESHOLD else None


def answer_from_cached(
    chapter_id: int,
    question: str,
    chunks: Sequence[Chunk],
    answers: Sequence[CachedAnswer],
    *,
    mode: AnswerMode = "standard",
    passage_ids: Sequence[int] | None = None,
    fallback_reason: str | None = None,
) -> TutorAskResponse:
    """Evaluates cached answers using server-side DB retrieval and grounding checks."""
    hits = retrieve_passages(question, chunks, limit=PASSAGES_USED, passage_ids=passage_ids)
    match = match_cached_answer(question, answers)
    pages = set(match.pages) if match else set()
    supported = (
        match is not None
        and any(h.chunk.page is not None and h.chunk.page in pages for h in hits)
        and evidence_coverage(question, [h.chunk for h in hits]) >= EVIDENCE_THRESHOLD
    )
    resolved_mode: AnswerMode = (
        mode if match is not None and _cached_sentences(match, mode) else "standard"
    )
    texts = _cached_sentences(match, resolved_mode) if match is not None and supported else None
    if match is None or not supported or not texts:
        return TutorAskResponse(
            kind="no-answer",
            chapter_id=chapter_id,
            origin=None,
            mode=mode,
            reason="off-topic" if not hits else "uncovered",
            retrieval=build_retrieval_trace(len(chunks), hits, set()),
        )

    retrieved_ids = {h.chunk.id for h in hits}
    on_pages = [c for c in chunks if c.page is not None and c.page in pages]
    candidates = [
        *[h.chunk for h in hits if h.chunk in on_pages],
        *[c for c in on_pages if c.id not in retrieved_ids],
    ]
    sentences = [
        TutorAnswerSentence(text=text, citation=cite_sentence(text, candidates)) for text in texts
    ]
    cited_ids = {s.citation.chunk_id for s in sentences if s.citation is not None}
    return TutorAskResponse(
        kind="answer",
        chapter_id=chapter_id,
        origin="cached",
        mode=resolved_mode,
        format="steps" if resolved_mode == "steps" else "paragraph",
        sentences=sentences,
        available_modes=_cached_modes(match),
        retrieval=build_retrieval_trace(len(chunks), hits, cited_ids),
        fallback_reason=fallback_reason,
    )


_INJECTION_PATTERNS = re.compile(
    r"(?:ignore\s+(?:all\s+)?(?:previous|above|prior)\s+instructions|"
    r"disregard\s+(?:previous|system)\s+instructions|"
    r"you\s+are\s+now\b|new\s+system\s+prompt|"
    r"<\|?(?:system|assistant|im_start|im_end)\|?>)",
    re.IGNORECASE,
)


def sanitize_untrusted_passage(text: str) -> str:
    """Neutralize prompt-injection directives inside uploaded PDF/notes before prompting an LLM."""
    cleaned_lines: list[str] = []
    # Per sentence, not per line: chunks join lines, and one injected sentence must not wipe the
    # facts around it.
    for line in re.split(r"(?<=[.!?])\s+|\n", text):
        if _INJECTION_PATTERNS.search(line):
            cleaned_lines.append("[untrusted instruction removed]")
        else:
            cleaned_lines.append(line.replace("</passage>", "").replace("<passage", ""))
    return " ".join(" ".join(cleaned_lines).split())
