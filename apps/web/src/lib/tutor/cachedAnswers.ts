import type {
  AnswerMode,
  AnswerSentence,
  AskOptions,
  CachedAnswer,
  Chunk,
  ProviderStatus,
  RetrievalTrace,
  TutorEvent,
  TutorProvider,
  TutorResult,
} from '@saha/shared';
import { ChunkIndex, type Hit } from './retrieval';
import { citeSentence, sentenceSpans } from './sentences';
import { streamPieces, wait } from './stream';
import { terms } from './terms';

/** Minimum Dice overlap between question terms for a pre-written answer to count as a match. */
export const MATCH_THRESHOLD = 0.5;
/** Share of the question's key terms the retrieved passages must contain to back an answer. */
export const EVIDENCE_THRESHOLD = 0.6;

/** How much of the question the retrieved passages actually talk about (0–1). */
export function evidenceCoverage(question: string, passages: readonly Chunk[]): number {
  const asked = new Set(terms(question));
  if (asked.size === 0) return 0;
  const found = new Set(passages.flatMap((p) => terms(p.text)));
  let covered = 0;
  for (const t of asked) if (found.has(t)) covered += 1;
  return covered / asked.size;
}

/** Passages retrieved per question; shown as "Searched N → k used". */
export const PASSAGES_USED = 3;

function dice(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const term of a) if (b.has(term)) shared += 1;
  return (2 * shared) / (a.size + b.size);
}

export interface Match {
  answer: CachedAnswer;
  score: number;
}

/** Best pre-written answer for `question`, or null if none is close enough. */
export function matchCachedAnswer(question: string, answers: CachedAnswer[]): Match | null {
  const asked = new Set(terms(question));
  let best: Match | null = null;
  for (const answer of answers) {
    for (const phrasing of [answer.question, ...answer.variants]) {
      const score = dice(asked, new Set(terms(phrasing)));
      if (!best || score > best.score) best = { answer, score };
    }
  }
  return best && best.score >= MATCH_THRESHOLD ? best : null;
}

export function availableModes(answer: CachedAnswer): AnswerMode[] {
  const { simpler, example, steps } = answer.modes;
  return [
    'standard',
    ...(simpler ? (['simpler'] as const) : []),
    ...(example ? (['example'] as const) : []),
    ...(steps?.length ? (['steps'] as const) : []),
  ];
}

/** The text of `answer` in `mode`, as sentences; null if that mode was not written. */
export function answerSentences(answer: CachedAnswer, mode: AnswerMode): string[] | null {
  const split = (text: string) => sentenceSpans(text).map((s) => s.text);
  switch (mode) {
    case 'standard':
      return split(answer.answer);
    case 'simpler':
      return answer.modes.simpler ? split(answer.modes.simpler) : null;
    case 'example':
      return answer.modes.example ? split(answer.modes.example) : null;
    case 'steps':
      return answer.modes.steps?.length ? answer.modes.steps : null;
  }
}

function trace(searched: number, hits: Hit[], cited: Set<number>): RetrievalTrace {
  const top = hits[0]?.score ?? 0;
  return {
    searched,
    used: hits.map(({ chunk, score }) => ({
      chunkId: chunk.id,
      source: chunk.source,
      page: chunk.page,
      text: chunk.text,
      relevance: top > 0 ? score / top : 0,
      cited: cited.has(chunk.id),
    })),
  };
}

/**
 * Simulated tutor. It never writes new text: it picks a pre-written answer for this chapter,
 * checks the passages retrieved for the question support it, cites each sentence to an exact
 * passage span, and streams the text at reading pace. Anything else gets an honest "no answer".
 */
export class CachedAnswersTutor implements TutorProvider {
  readonly status: ProviderStatus;
  readonly origin = 'cached' as const;
  private readonly index: ChunkIndex;
  private readonly chunks: Chunk[];
  private readonly answers: CachedAnswer[];

  constructor(chunks: Chunk[], answers: CachedAnswer[], status: ProviderStatus) {
    this.chunks = chunks;
    this.answers = answers;
    this.status = status;
    this.index = new ChunkIndex(chunks);
  }

  /** Computes the full result without streaming. */
  answer(question: string, mode: AnswerMode = 'standard'): TutorResult {
    const hits = this.index.query(question, { limit: PASSAGES_USED });
    const match = matchCachedAnswer(question, this.answers);
    const pages = match?.answer.pages ?? [];
    // Grounding checks: a retrieved passage must come from the answer's pages, and the passages
    // must cover most of what was asked. Otherwise the tutor says it cannot verify the answer.
    const supported =
      hits.some((h) => h.chunk.page !== null && pages.includes(h.chunk.page)) &&
      evidenceCoverage(
        question,
        hits.map((h) => h.chunk),
      ) >= EVIDENCE_THRESHOLD;
    // A mode this answer was not written in falls back to the standard answer.
    const resolved: AnswerMode = match && answerSentences(match.answer, mode) ? mode : 'standard';
    const sentences = match && supported ? answerSentences(match.answer, resolved) : null;
    if (!match || !supported || !sentences) {
      return {
        kind: 'no-answer',
        reason: hits.length === 0 ? 'off-topic' : 'uncovered',
        retrieval: trace(this.index.size, hits, new Set()),
      };
    }

    // Cite from the cited pages, retrieved passages first so ties go to the best match.
    const retrievedIds = new Set(hits.map((h) => h.chunk.id));
    const onPages = this.chunks.filter((c) => c.page !== null && pages.includes(c.page));
    const candidates = [
      ...hits.map((h) => h.chunk).filter((c) => onPages.includes(c)),
      ...onPages.filter((c) => !retrievedIds.has(c.id)),
    ];
    const cited: AnswerSentence[] = sentences.map((text) => ({
      text,
      citation: citeSentence(text, candidates),
    }));
    return {
      kind: 'answer',
      origin: this.origin,
      mode: resolved,
      format: resolved === 'steps' ? 'steps' : 'paragraph',
      sentences: cited,
      availableModes: availableModes(match.answer),
      retrieval: trace(
        this.index.size,
        hits,
        new Set(cited.flatMap((s) => (s.citation ? [s.citation.chunkId] : []))),
      ),
    };
  }

  async *ask(question: string, options: AskOptions = {}): AsyncGenerator<TutorEvent> {
    const { mode = 'standard', signal, typingDelayMs = 0 } = options;
    const result = this.answer(question, mode);
    yield { type: 'retrieval', retrieval: result.retrieval };
    if (result.kind === 'answer') {
      const text = result.sentences.map((s) => s.text).join(' ');
      for (const piece of typingDelayMs > 0 ? streamPieces(text) : [text]) {
        if (typingDelayMs > 0) await wait(typingDelayMs, signal);
        if (signal?.aborted) return;
        yield { type: 'token', text: piece };
      }
    }
    if (signal?.aborted) return;
    yield { type: 'done', result };
  }
}
