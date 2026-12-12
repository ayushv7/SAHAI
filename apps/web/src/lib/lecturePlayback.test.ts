import { describe, expect, it } from 'vitest';
import { LINE_PAUSE_MS, playbackAt, scriptDuration, WORD_MS } from './lecturePlayback';

const lines = ['One two three.', 'Four five.'];

describe('scripted caption playback', () => {
  it('reveals words one at a time, then holds the full line', () => {
    expect(playbackAt(lines, 0)).toEqual({ done: [], current: 'One', finished: false });
    expect(playbackAt(lines, WORD_MS * 2).current).toBe('One two three.');
    expect(playbackAt(lines, WORD_MS * 3 + LINE_PAUSE_MS - 1).current).toBe('One two three.');
  });

  it('moves finished lines into history and ends', () => {
    const second = playbackAt(lines, WORD_MS * 3 + LINE_PAUSE_MS);
    expect(second).toEqual({ done: ['One two three.'], current: 'Four', finished: false });
    expect(playbackAt(lines, scriptDuration(lines))).toEqual({
      done: lines,
      current: '',
      finished: true,
    });
  });
});
