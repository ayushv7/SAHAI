import { describe, expect, it } from 'vitest';
import { highlight, matches } from './textSearch';
import { chapterSections } from '../components/lesson/chapterSections';
import { chapter } from '../test/fixtures';

describe('highlight', () => {
  it('marks every case-insensitive match', () => {
    expect(highlight('Ohm said ohm twice', 'OHM')).toEqual([
      { text: 'Ohm', match: true },
      { text: ' said ', match: false },
      { text: 'ohm', match: true },
      { text: ' twice', match: false },
    ]);
  });

  it('returns the whole text when the query is blank', () => {
    expect(highlight('Current', '  ')).toEqual([{ text: 'Current', match: false }]);
    expect(matches('Current', '')).toBe(true);
    expect(matches('Current', 'volt')).toBe(false);
  });
});

describe('chapterSections', () => {
  it('groups reading chunks by page, then notes, and leaves out transcripts', () => {
    expect(
      chapterSections(chapter.chunks).map((s) => [s.label, s.chunks.map((c) => c.id)]),
    ).toEqual([
      ['Page 1', [10, 11]],
      ['Page 2', [12]],
      ['Teacher notes', [13]],
    ]);
  });
});
