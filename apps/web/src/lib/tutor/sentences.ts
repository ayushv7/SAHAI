import type { Chunk, Citation } from '@saha/shared';
import { terms } from './terms';

export interface Span {
  text: string;
  start: number;
  end: number;
}

/** Sentence spans of `text`, with offsets into the original string. */
export function sentenceSpans(text: string): Span[] {
  const spans: Span[] = [];
  // A sentence ends at . ! or ? followed by space and an upper-case letter, digit or quote.
  const boundary = /[.!?]+(?=\s+["'(A-Z0-9])|[.!?]+\s*$/g;
  let from = 0;
  const push = (end: number) => {
    const raw = text.slice(from, end);
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (trimmed)
      spans.push({ text: trimmed, start: from + lead, end: from + lead + trimmed.length });
  };
  for (const match of text.matchAll(boundary)) {
    const end = match.index + match[0].trimEnd().length;
    push(end);
    from = end;
  }
  push(text.length);
  return spans;
}

/** Minimum term overlap (Dice) between an answer sentence and a passage sentence to cite it. */
export const CITE_THRESHOLD = 0.3;

function dice(a: string[], b: string[]): number {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const t of left) if (right.has(t)) shared += 1;
  return (2 * shared) / (left.size + right.size);
}

/**
 * Finds the passage sentence that best supports `sentence`. Candidates earlier in the list win
 * ties, so pass them in retrieval order. Returns null rather than a weak citation.
 */
export function citeSentence(sentence: string, candidates: Chunk[]): Citation | null {
  const wanted = terms(sentence);
  let best: { citation: Citation; score: number } | null = null;
  for (const chunk of candidates) {
    for (const span of sentenceSpans(chunk.text)) {
      const score = dice(wanted, terms(span.text));
      if (score > (best?.score ?? 0)) {
        best = {
          score,
          citation: {
            chunkId: chunk.id,
            source: chunk.source,
            page: chunk.page,
            start: span.start,
            end: span.end,
          },
        };
      }
    }
  }
  return best && best.score >= CITE_THRESHOLD ? best.citation : null;
}
