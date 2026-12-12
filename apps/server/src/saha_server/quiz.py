"""Practice quizzes: pre-verified fixture banks plus ULR/local-AI MCQ generation."""

from __future__ import annotations

import hashlib
import http.client
import json
import logging
import re
from collections.abc import Sequence
from pathlib import Path
from urllib.parse import urlsplit

from pydantic import BaseModel, ValidationError

from saha_server.config import Settings
from saha_server.schemas import Chunk, QuizQuestion
from saha_server.tutor_retrieval import answer_grounding_ratio, sanitize_untrusted_passage
from saha_server.ulr import UlrDocument

log = logging.getLogger(__name__)

_DEFINITION_RE = re.compile(
    r"([A-Z][A-Za-z0-9\s\-]{2,40}?)\s+(?:is|are|refers\s+to|means)\s+([^.?!]{12,120})[.?!]"
)


class _QuizFile(BaseModel):
    pdf_sha256: str
    questions: list[QuizQuestion]


class _GeneratedMcq(BaseModel):
    topic: str
    page: int
    prompt: str
    options: list[str]
    answer_index: int
    explanation: str
    hint: str | None = None


class _GeneratedQuizPayload(BaseModel):
    questions: list[_GeneratedMcq] = []


class QuizBank:
    def __init__(self, by_pdf: dict[str, list[QuizQuestion]]) -> None:
        self.by_pdf = by_pdf

    @classmethod
    def from_dir(cls, directory: Path) -> QuizBank:
        by_pdf: dict[str, list[QuizQuestion]] = {}
        for path in sorted(directory.glob("*.json")):
            try:
                parsed = _QuizFile.model_validate(json.loads(path.read_text(encoding="utf-8")))
            except (ValidationError, json.JSONDecodeError):
                log.exception("Skipping invalid quiz file %s", path)
                continue
            by_pdf.setdefault(parsed.pdf_sha256, []).extend(parsed.questions)
        return cls(by_pdf)

    def questions_for(self, pdf_sha256: str | None) -> list[QuizQuestion]:
        return self.by_pdf.get(pdf_sha256, []) if pdf_sha256 else []


def _stable_id(prefix: str, seed: str) -> str:
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()[:10]
    return f"{prefix}-{digest}"


def _equation_distractors(raw_eq: str) -> tuple[list[str], int] | None:
    if "=" not in raw_eq:
        return None
    lhs, _, rhs = raw_eq.partition("=")
    lhs_s, rhs_s = lhs.strip(), rhs.strip()
    if not lhs_s or not rhs_s:
        return None

    candidates: list[str] = []
    if "*" in rhs_s:
        candidates = [
            f"{lhs_s} = {rhs_s}",
            f"{lhs_s} = {rhs_s.replace('*', '+', 1)}",
            f"{lhs_s} = {rhs_s.replace('*', '/', 1)}",
            f"{lhs_s} = {rhs_s.replace('*', '-', 1)}",
        ]
    elif "/" in rhs_s:
        candidates = [
            f"{lhs_s} = {rhs_s}",
            f"{lhs_s} = {rhs_s.replace('/', '*', 1)}",
            f"{lhs_s} = {rhs_s.replace('/', '+', 1)}",
            f"{lhs_s} = {rhs_s.replace('/', '-', 1)}",
        ]
    elif "+" in rhs_s:
        candidates = [
            f"{lhs_s} = {rhs_s}",
            f"{lhs_s} = {rhs_s.replace('+', '-', 1)}",
            f"{lhs_s} = {rhs_s.replace('+', '*', 1)}",
            f"{lhs_s} = {rhs_s.replace('+', '/', 1)}",
        ]
    else:
        return None

    deduped = list(dict.fromkeys(candidates))
    if len(deduped) != 4:
        return None
    # Place correct expression at deterministic non-zero index based on hash.
    idx = int(hashlib.sha256(raw_eq.encode("utf-8")).hexdigest()[:2], 16) % 4
    reordered = deduped[1:]
    reordered.insert(idx, deduped[0])
    return reordered, idx


def _validated_question(
    *,
    qid: str,
    topic: str,
    page: int,
    prompt: str,
    options: list[str],
    answer_index: int,
    explanation: str,
    hint: str | None,
    origin: str,
    valid_pages: set[int],
) -> QuizQuestion | None:
    clean_opts = [" ".join(o.split()).strip() for o in options if o and o.strip()]
    lower_opts = {o.casefold() for o in clean_opts}
    if len(clean_opts) != 4 or len(lower_opts) != 4:
        return None
    if not (0 <= answer_index < 4):
        return None
    safe_page = page if page in valid_pages else min(valid_pages, default=1)
    if safe_page < 1 or not prompt.strip() or not explanation.strip():
        return None
    return QuizQuestion(
        id=qid,
        topic=topic.strip() or "Chapter review",
        page=safe_page,
        prompt=prompt.strip(),
        options=clean_opts,
        answer_index=answer_index,
        explanation=explanation.strip(),
        hint=hint,
        origin=origin,  # type: ignore[arg-type]
    )


def validate_question_grounding(question: QuizQuestion, chunks: Sequence[Chunk]) -> bool:
    """Verify the question's explanation and correct answer are supported by the cited page."""
    pdf_chunks = [c for c in chunks if c.source == "pdf"]
    if not pdf_chunks:
        return True
    on_page = [c for c in pdf_chunks if c.page == question.page] or pdf_chunks
    evidence = f"{question.explanation} {question.options[question.answer_index]}"
    return answer_grounding_ratio(evidence, question.prompt, on_page) >= 0.35


def generate_ulr_questions(
    ulr: UlrDocument | None,
    chunks: Sequence[Chunk],
    *,
    pdf_sha256: str = "",
    max_questions: int = 5,
) -> list[QuizQuestion]:
    """Deterministically generate validated MCQs strictly from stored ULR and chunks."""
    pdf_chunks = [c for c in chunks if c.source == "pdf"]
    valid_pages = {c.page for c in pdf_chunks if c.page is not None}
    if ulr is not None:
        valid_pages.update(p.page for p in ulr.pages)
    if not valid_pages:
        valid_pages = {1}

    prefix = pdf_sha256[:8] or "ulr"
    generated: list[QuizQuestion] = []
    seen_prompts: set[str] = set()

    # 1. Generate equation relation MCQs from ULR equations.
    if ulr is not None:
        section_by_page: dict[int, str] = {}
        for sec in ulr.sections:
            for p in range(sec.page_start, sec.page_end + 1):
                section_by_page.setdefault(p, sec.title)

        for eq in ulr.equations:
            if len(generated) >= max_questions:
                break
            built = _equation_distractors(eq.raw_text)
            if built is None:
                continue
            options, ans_idx = built
            page = eq.provenance.page
            topic = section_by_page.get(page, ulr.title)
            prompt = f"Which relationship is stated on page {page}?"
            if prompt in seen_prompts:
                continue
            q = _validated_question(
                qid=_stable_id(f"gen-{prefix}", eq.raw_text),
                topic=topic[:50],
                page=page,
                prompt=prompt,
                options=options,
                answer_index=ans_idx,
                explanation=f"Page {page} states the relation: {eq.raw_text}.",
                hint=f"Check the equation listed on page {page} under {topic[:40]}.",
                origin="generated-ulr",
                valid_pages=valid_pages,
            )
            if q is not None:
                seen_prompts.add(prompt)
                generated.append(q)

    # 2. Generate grounded comprehension MCQs from textbook definitions across ULR blocks/chunks.
    text_sources: list[tuple[int, str, str]] = []
    if ulr is not None:
        sec_titles = {s.id: s.title for s in ulr.sections}
        for block in ulr.text_blocks:
            if block.kind in {"paragraph", "list_item"}:
                text_sources.append(
                    (
                        block.provenance.page,
                        sec_titles.get(block.section_id or "", ulr.title),
                        block.text,
                    )
                )
    if not text_sources:
        for chunk in pdf_chunks:
            text_sources.append((chunk.page or 1, "Chapter concepts", chunk.text))

    definitions: list[tuple[int, str, str, str]] = []
    for page, topic, text in text_sources:
        for match in _DEFINITION_RE.finditer(text):
            subject = " ".join(match.group(1).split()).strip()
            predicate = " ".join(match.group(2).split()).strip()
            if 2 <= len(subject.split()) <= 5 and 3 <= len(predicate.split()) <= 16:
                definitions.append((page, topic, subject, predicate))

    fallback_distractors = [
        "Only occurs when a circuit is completely open",
        "Cannot happen in any closed conductor",
        "Stays unrelated to potential difference or charge",
        "Removes all resistance from the material permanently",
    ]
    for idx, (page, topic, subject, predicate) in enumerate(definitions):
        if len(generated) >= max_questions:
            break
        prompt = f"According to page {page}, what does the text state about {subject}?"
        if prompt in seen_prompts:
            continue
        other_preds = [d[3] for i, d in enumerate(definitions) if i != idx and d[3] != predicate]
        distractors = (other_preds + fallback_distractors)[:3]
        raw_options = [predicate, *distractors]
        if len(set(raw_options)) < 4:
            continue
        ans_idx = (idx + page) % 4
        options = raw_options[1:]
        options.insert(ans_idx, raw_options[0])
        q = _validated_question(
            qid=_stable_id(f"gen-{prefix}", f"{page}:{subject}:{predicate}"),
            topic=topic[:50],
            page=page,
            prompt=prompt,
            options=options,
            answer_index=ans_idx,
            explanation=f"{subject} is/are {predicate}.",
            hint=f"Read page {page} where {subject} is defined.",
            origin="generated-ulr",
            valid_pages=valid_pages,
        )
        if q is not None:
            seen_prompts.add(prompt)
            generated.append(q)

    return generated


def generate_local_llm_questions(
    chunks: Sequence[Chunk],
    *,
    settings: Settings,
    pdf_sha256: str = "",
    max_questions: int = 3,
) -> list[QuizQuestion]:
    """Optionally generate validated MCQs using the local Ollama chat endpoint."""
    pdf_chunks = [c for c in chunks if c.source == "pdf"][:4]
    valid_pages = {c.page for c in pdf_chunks if c.page is not None}
    if not pdf_chunks or not valid_pages or settings.tutor != "ollama":
        return []

    passages_text = "\n".join(
        f"<passage page='{c.page or 1}'>{sanitize_untrusted_passage(c.text)}</passage>"
        for c in pdf_chunks
    )
    prompt = (
        f"Generate up to {max_questions} multiple-choice questions"
        " grounded ONLY in these passages. "
        "Each question must include topic, page (integer from the passages), prompt, exactly 4 "
        "distinct options, answer_index (0-3), explanation copied/derived from the passage, and "
        "optional hint.\n\n" + passages_text
    )
    parsed_url = urlsplit(settings.ollama_base_url)
    host_port = parsed_url.netloc
    payload = {
        "model": settings.ollama_model,
        "stream": False,
        "format": "json",
        "messages": [
            {"role": "system", "content": "Output valid JSON matching {questions: [...]} only."},
            {"role": "user", "content": prompt},
        ],
    }
    conn = (
        http.client.HTTPSConnection(host_port, timeout=settings.ollama_timeout_seconds)
        if parsed_url.scheme == "https"
        else http.client.HTTPConnection(host_port, timeout=settings.ollama_timeout_seconds)
    )
    try:
        conn.request(
            "POST",
            "/api/chat",
            body=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        resp = conn.getresponse()
        if resp.status != 200:
            return []
        raw_body = json.loads(resp.read().decode("utf-8"))
        content = raw_body.get("message", {}).get("content", "")
        parsed = _GeneratedQuizPayload.model_validate_json(content)
    except (OSError, http.client.HTTPException, json.JSONDecodeError, ValidationError):
        return []
    finally:
        conn.close()

    prefix = pdf_sha256[:8] or "llm"
    out: list[QuizQuestion] = []
    for item in parsed.questions[:max_questions]:
        q = _validated_question(
            qid=_stable_id(f"llm-{prefix}", item.prompt),
            topic=item.topic,
            page=item.page,
            prompt=item.prompt,
            options=item.options,
            answer_index=item.answer_index,
            explanation=item.explanation,
            hint=item.hint,
            origin="generated-local",
            valid_pages=valid_pages,
        )
        if q is not None and validate_question_grounding(q, pdf_chunks):
            out.append(q)
    return out


def generate_chapter_quiz(
    ulr: UlrDocument | None,
    chunks: Sequence[Chunk],
    *,
    settings: Settings,
    pdf_sha256: str = "",
    max_questions: int = 5,
) -> tuple[list[QuizQuestion], str, str | None]:
    """Generate derived chapter MCQs using local LLM when enabled, grounded in ULR fallback."""
    if settings.tutor == "ollama":
        llm_questions = generate_local_llm_questions(
            chunks, settings=settings, pdf_sha256=pdf_sha256, max_questions=max_questions
        )
        if llm_questions:
            return (llm_questions, "generated-local", settings.ollama_model)
    ulr_questions = generate_ulr_questions(
        ulr, chunks, pdf_sha256=pdf_sha256, max_questions=max_questions
    )
    return (ulr_questions, "generated-ulr", None)
