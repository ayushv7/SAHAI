import { describe, expect, it } from 'vitest';
import { markSpoken, sentenceOffsets } from './highlight';
import { wordEnd } from '../speech/engine';
import { exchangesReducer, type Exchange } from '../../components/tutor/exchanges';

describe('read-aloud word highlight', () => {
  const first = 'Ohm’s law links V and I.';
  const second = 'V = IR.';
  const offsets = sentenceOffsets([first, second]);

  it('computes sentence offsets in the spoken text', () => {
    expect(offsets).toEqual([0, 25]);
    expect(`${first} ${second}`.slice(25, 32)).toBe(second);
  });

  it('marks only the spoken word, in the sentence that contains it', () => {
    expect(markSpoken(first, 0, [6, 9])).toEqual([
      { text: 'Ohm’s ', start: 0, marked: false },
      { text: 'law', start: 6, marked: true },
      { text: ' links V and I.', start: 9, marked: false },
    ]);
    expect(markSpoken(second, 25, [6, 9])).toEqual([{ text: 'V = IR.', start: 25, marked: false }]);
    expect(markSpoken(second, 25, null)).toHaveLength(1);
  });

  it('finds word ends when the browser omits charLength', () => {
    expect(wordEnd('Ohm’s law links', 6)).toBe(9);
    expect(wordEnd('end', 3)).toBe(3);
  });
});

describe('exchangesReducer', () => {
  const start = exchangesReducer([], { type: 'start', id: 1, question: 'Q', mode: 'standard' });

  it('adds newest first and streams tokens', () => {
    const two = exchangesReducer(start, { type: 'start', id: 2, question: 'Q2', mode: 'standard' });
    expect(two.map((e) => e.id)).toEqual([2, 1]);
    const streamed = exchangesReducer(
      exchangesReducer(start, { type: 'token', id: 1, text: 'V = ' }),
      { type: 'token', id: 1, text: 'IR' },
    );
    expect(streamed[0]).toMatchObject({ status: 'streaming', streamed: 'V = IR' });
  });

  it('keeps mode buttons while a new mode streams, and only stops active exchanges', () => {
    const done: Exchange[] = exchangesReducer(start, {
      type: 'done',
      id: 1,
      result: {
        kind: 'answer',
        origin: 'cached',
        mode: 'standard',
        format: 'paragraph',
        sentences: [],
        availableModes: ['standard', 'simpler'],
        retrieval: { searched: 1, used: [] },
      },
    });
    expect(exchangesReducer(done, { type: 'stopped', id: 1 })[0]?.status).toBe('done');
    const restarted = exchangesReducer(done, { type: 'restart', id: 1, mode: 'simpler' });
    expect(restarted[0]).toMatchObject({
      status: 'searching',
      mode: 'simpler',
      result: null,
      modes: ['standard', 'simpler'],
    });
  });
});
