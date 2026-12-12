/** Timing for the landing page's scripted caption demo. */
export const WORD_MS = 230;
export const LINE_PAUSE_MS = 900;

export interface Playback {
  /** Lines already finished. */
  done: string[];
  /** Words of the current line shown so far. */
  current: string;
  finished: boolean;
}

/** What the captions show `elapsedMs` into the script. */
export function playbackAt(lines: readonly string[], elapsedMs: number): Playback {
  let remaining = Math.max(0, elapsedMs);
  for (let i = 0; i < lines.length; i++) {
    const words = (lines[i] ?? '').split(/\s+/).filter(Boolean);
    const speaking = words.length * WORD_MS;
    if (remaining < speaking) {
      const shown = Math.floor(remaining / WORD_MS) + 1;
      return { done: lines.slice(0, i), current: words.slice(0, shown).join(' '), finished: false };
    }
    remaining -= speaking;
    if (remaining < LINE_PAUSE_MS) {
      return { done: lines.slice(0, i), current: lines[i] ?? '', finished: false };
    }
    remaining -= LINE_PAUSE_MS;
  }
  return { done: [...lines], current: '', finished: true };
}

export function scriptDuration(lines: readonly string[]): number {
  return lines.reduce(
    (ms, line) => ms + line.split(/\s+/).filter(Boolean).length * WORD_MS + LINE_PAUSE_MS,
    0,
  );
}
