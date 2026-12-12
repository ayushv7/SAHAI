export interface Piece {
  text: string;
  /** Offset of this piece in the full answer text. */
  start: number;
  marked: boolean;
}

/**
 * Splits one sentence (starting at `offset` in the full text) around the word currently being
 * spoken, given as [start, end) offsets into the full text.
 */
export function markSpoken(
  sentence: string,
  offset: number,
  spoken: readonly [number, number] | null,
): Piece[] {
  const whole: Piece[] = [{ text: sentence, start: offset, marked: false }];
  if (!spoken) return whole;
  const from = Math.max(spoken[0], offset) - offset;
  const to = Math.min(spoken[1], offset + sentence.length) - offset;
  if (from >= to) return whole;
  return [
    { text: sentence.slice(0, from), start: offset, marked: false },
    { text: sentence.slice(from, to), start: offset + from, marked: true },
    { text: sentence.slice(to), start: offset + to, marked: false },
  ].filter((p) => p.text.length > 0);
}

/** Start offset of each sentence when joined with single spaces. */
export function sentenceOffsets(sentences: readonly string[]): number[] {
  const offsets: number[] = [];
  let at = 0;
  for (const s of sentences) {
    offsets.push(at);
    at += s.length + 1;
  }
  return offsets;
}
