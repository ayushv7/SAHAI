import { describe, expect, it } from 'vitest';
import type { TutorEvent } from '@saha/shared';
import { CachedAnswersTutor, matchCachedAnswer, PASSAGES_USED } from './cachedAnswers';
import { ChunkIndex } from './retrieval';
import { citeSentence, sentenceSpans } from './sentences';
import { processTerm, terms } from './terms';
import { chunkWith, sampleChunks, samplePack } from '../../test/sampleChapter';

const tutor = (chunks = sampleChunks) =>
  new CachedAnswersTutor(chunks, samplePack.answers, samplePack.provider);

async function collect(events: AsyncIterable<TutorEvent>): Promise<TutorEvent[]> {
  const out: TutorEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

describe('terms', () => {
  it('drops stop words and possessives and stems plurals', () => {
    expect(terms('What is Ohm’s law?')).toEqual(['ohm', 'law']);
    expect(terms('How do resistances add in series circuits?')).toEqual([
      'resistance',
      'add',
      'series',
      'circuit',
    ]);
    expect(processTerm('the')).toBeNull();
    expect(processTerm('batteries')).toBe('battery');
  });
});

describe('retrieval ranking on the real chapter chunks', () => {
  const index = new ChunkIndex(sampleChunks);
  const cases: [string, string][] = [
    ['What is Ohm’s law?', 'V = IR'],
    ['how is a voltmeter connected', 'voltmeter is connected in parallel'],
    ['why are homes wired in parallel', 'Homes are wired in parallel'],
    ['what unit is current measured in', 'measured in amperes'],
    ['what is the total resistance in series', 'R = R1 + R2 + R3'],
    ['is current used up by the bulb', 'used up'],
  ];

  it.each(cases)('“%s” ranks the passage containing “%s” first', (question, phrase) => {
    expect(index.query(question)[0]?.chunk.id).toBe(chunkWith(phrase).id);
  });

  it('limits results to given pages and finds nothing off-topic', () => {
    const hits = index.query('current', { limit: 10, pages: [3] });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.chunk.page === 3)).toBe(true);
    expect(index.query('Who won the cricket world cup?')).toEqual([]);
  });
});

describe('citation offsets', () => {
  it('sentence spans slice back to their own text', () => {
    for (const chunk of sampleChunks) {
      for (const span of sentenceSpans(chunk.text)) {
        expect(chunk.text.slice(span.start, span.end)).toBe(span.text);
      }
    }
    expect(sentenceSpans('One here. Two (A) there! Three').map((s) => s.text)).toEqual([
      'One here.',
      'Two (A) there!',
      'Three',
    ]);
  });

  it('cites the exact sentence that supports an answer sentence', () => {
    const chunk = chunkWith('V = IR');
    const citation = citeSentence('Write this as V = IR, with potential difference across it.', [
      chunk,
    ]);
    expect(citation).not.toBeNull();
    if (!citation) return;
    expect(citation.chunkId).toBe(chunk.id);
    expect(chunk.text.slice(citation.start, citation.end)).toMatch(
      /^Ohm's law states that.*V = IR\.$/,
    );
  });

  it('prefers earlier candidates on ties and refuses weak matches', () => {
    const a = { id: 1, source: 'pdf' as const, page: 1, text: 'Charge flows in a circuit.' };
    const b = { ...a, id: 2 };
    expect(citeSentence('Charge flows in a circuit.', [b, a])?.chunkId).toBe(2);
    expect(citeSentence('Plants make food from sunlight.', sampleChunks)).toBeNull();
  });
});

describe('matchCachedAnswer', () => {
  it('matches every pre-written phrasing to its own answer', () => {
    for (const answer of samplePack.answers) {
      for (const phrasing of [answer.question, ...answer.variants]) {
        expect(matchCachedAnswer(phrasing, samplePack.answers)?.answer.id, phrasing).toBe(
          answer.id,
        );
      }
    }
  });

  it('matches paraphrases but not different questions', () => {
    expect(matchCachedAnswer('explain ohms law please', samplePack.answers)?.answer.id).toBe(
      'ohms-law',
    );
    expect(
      matchCachedAnswer(
        'What current flows through a 3 ohm resistor on a 6 V cell?',
        samplePack.answers,
      ),
    ).toBeNull();
  });
});

describe('CachedAnswersTutor', () => {
  it('answers with exact citations on the answer’s pages and a retrieval trace', () => {
    const result = tutor().answer('What is Ohm’s law?');
    expect(result.kind).toBe('answer');
    if (result.kind !== 'answer') return;
    expect(result.origin).toBe('cached');
    const citations = result.sentences.flatMap((s) => (s.citation ? [s.citation] : []));
    expect(citations.length).toBeGreaterThan(0);
    for (const c of citations) {
      const chunk = sampleChunks.find((x) => x.id === c.chunkId);
      expect(c.page).toBe(2);
      expect(sentenceSpans(chunk?.text ?? '').map((s) => [s.start, s.end])).toContainEqual([
        c.start,
        c.end,
      ]);
    }
    const { searched, used } = result.retrieval;
    expect(searched).toBe(sampleChunks.length);
    expect(used.length).toBeLessThanOrEqual(PASSAGES_USED);
    expect(used[0]?.relevance).toBe(1);
    expect(used.map((p) => p.relevance)).toEqual(
      [...used.map((p) => p.relevance)].sort((a, b) => b - a),
    );
    expect(used.filter((p) => p.cited).map((p) => p.chunkId)).toEqual(
      expect.arrayContaining([...new Set(citations.map((c) => c.chunkId))]),
    );
  });

  it('serves modes, and falls back to standard for a mode that was not written', () => {
    const steps = tutor().answer('What is Ohm’s law?', 'steps');
    expect(steps).toMatchObject({ kind: 'answer', mode: 'steps', format: 'steps' });
    expect(steps.kind === 'answer' && steps.availableModes).toEqual([
      'standard',
      'simpler',
      'example',
      'steps',
    ]);
    const missing = tutor().answer('What is potential difference?', 'example');
    expect(missing).toMatchObject({ kind: 'answer', mode: 'standard' });
  });

  it('refuses when retrieval does not support the matched answer', () => {
    const withoutPage2 = sampleChunks.filter((c) => c.page !== 2);
    expect(tutor(withoutPage2).answer('What is Ohm’s law?').kind).toBe('no-answer');
  });

  it('separates uncovered from off-topic questions', () => {
    const uncovered = tutor().answer('What current flows through a 3 ohm resistor on a 6 V cell?');
    expect(uncovered).toMatchObject({ kind: 'no-answer', reason: 'uncovered' });
    expect(uncovered.retrieval.used.length).toBeGreaterThan(0);
    expect(tutor().answer('Who won the cricket world cup?')).toMatchObject({
      kind: 'no-answer',
      reason: 'off-topic',
      retrieval: { used: [] },
    });
  });

  it('streams retrieval, then words, then the result', async () => {
    const events = await collect(tutor().ask('What is Ohm’s law?', { typingDelayMs: 1 }));
    expect(events[0]?.type).toBe('retrieval');
    expect(events.at(-1)?.type).toBe('done');
    const tokens = events.filter((e) => e.type === 'token').map((e) => e.text);
    expect(tokens.length).toBeGreaterThan(3);
    const done = events.at(-1);
    const full =
      done?.type === 'done' && done.result.kind === 'answer'
        ? done.result.sentences.map((s) => s.text).join(' ')
        : '';
    expect(tokens.join('').trim()).toBe(full);
  });

  it('stops streaming when aborted and never sends the result', async () => {
    const controller = new AbortController();
    const events: TutorEvent[] = [];
    const run = async () => {
      for await (const event of tutor().ask('What is Ohm’s law?', {
        typingDelayMs: 1,
        signal: controller.signal,
      })) {
        events.push(event);
        if (event.type === 'token') controller.abort();
      }
    };
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
    expect(events.filter((e) => e.type === 'token')).toHaveLength(1);
    expect(events.some((e) => e.type === 'done')).toBe(false);
  });
});
