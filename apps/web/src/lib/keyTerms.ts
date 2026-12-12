import type { QuizQuestion } from '@saha/shared';

const SMALL_WORDS = new Set(['and', 'or', 'the', 'of', 'in', 'a']);

/** Key terms of a chapter, taken from its quiz topics ("Series and parallel" → series, parallel). */
export function keyTermsFrom(questions: QuizQuestion[]): string[] {
  const terms = new Set<string>();
  for (const { topic } of questions) {
    const lower = topic.toLowerCase();
    if (lower.includes(' and ')) {
      for (const part of lower.split(/\s+and\s+/)) terms.add(part.trim());
    } else {
      terms.add(lower.replace(/s$/, ''));
    }
  }
  return [...terms].filter((t) => t && !SMALL_WORDS.has(t)).sort((a, b) => b.length - a.length);
}

export interface TermSegment {
  text: string;
  term: boolean;
}

/** Splits text around key terms (whole words, any case, simple plurals) for <mark> highlighting. */
export function markTerms(text: string, terms: readonly string[]): TermSegment[] {
  if (terms.length === 0) return [{ text, term: false }];
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]"));
  const pattern = new RegExp(`\\b(?:${escaped.join('|')})(?:s|es)?\\b`, 'gi');
  const segments: TermSegment[] = [];
  let from = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > from) segments.push({ text: text.slice(from, match.index), term: false });
    segments.push({ text: match[0], term: true });
    from = match.index + match[0].length;
  }
  if (from < text.length) segments.push({ text: text.slice(from), term: false });
  return segments;
}

/** Breaks a caption line into short chunks (at most `maxWords`), preferring commas. */
export function chunkLine(line: string, maxWords = 7): string[] {
  const chunks: string[] = [];
  for (const clause of line.split(/(?<=[,;:])\s+/)) {
    const words = clause.split(/\s+/).filter(Boolean);
    for (let i = 0; i < words.length; i += maxWords)
      chunks.push(words.slice(i, i + maxWords).join(' '));
  }
  return chunks;
}
