import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TutorAskResponse, TutorEvent } from '@saha/shared';
import { useNetwork } from '../../stores/network';
import { LocalModelTutor } from './localModel';
import { chunkWith, sampleChunks, samplePack } from '../../test/sampleChapter';

const localStatus = { kind: 'tutor' as const, name: 'Local model', simulated: false };

async function collect(events: AsyncIterable<TutorEvent>): Promise<TutorEvent[]> {
  const out: TutorEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

describe('LocalModelTutor', () => {
  beforeEach(() => {
    useNetwork.getState().setDemo('online');
    useNetwork.getState().setServerReachable(true);
  });

  afterEach(() => {
    useNetwork.getState().setDemo('online');
    useNetwork.getState().setServerReachable(true);
    useNetwork.getState().setEnvironment('development');
    vi.unstubAllGlobals();
  });

  it('pre-retrieves with MiniSearch, calls backend /tutor/ask, and reports local-model origin', async () => {
    const ohmChunk = chunkWith('V = IR');
    const spanStart = ohmChunk.text.indexOf("Ohm's law");
    const serverPayload: TutorAskResponse = {
      kind: 'answer',
      chapter_id: 1,
      origin: 'local-model',
      mode: 'standard',
      format: 'paragraph',
      sentences: [
        {
          text: 'At constant temperature, current is proportional to potential difference.',
          citation: {
            chunk_id: ohmChunk.id,
            source: 'pdf',
            page: 2,
            start: spanStart,
            end: ohmChunk.text.length,
          },
        },
      ],
      available_modes: ['standard', 'simpler', 'example', 'steps'],
      reason: null,
      retrieval: {
        searched: sampleChunks.length,
        used: [
          {
            chunk_id: ohmChunk.id,
            source: 'pdf',
            page: 2,
            text: ohmChunk.text,
            relevance: 1,
            cited: true,
          },
        ],
      },
      fallback_reason: null,
    };

    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(serverPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const tutor = new LocalModelTutor(1, sampleChunks, samplePack.answers, localStatus);
    const events = await collect(tutor.ask("Explain Ohm's law"));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/chapters/1/tutor/ask');
    expect(init.method).toBe('POST');
    const sent = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
      question: string;
      mode: string;
      passage_ids: number[];
    };
    expect(sent.question).toBe("Explain Ohm's law");
    expect(sent.mode).toBe('standard');
    expect(sent.passage_ids.length).toBeLessThanOrEqual(3);
    expect(sent.passage_ids).toContain(ohmChunk.id);

    const done = events.at(-1);
    expect(done?.type).toBe('done');
    if (done?.type !== 'done' || done.result.kind !== 'answer') return;
    expect(done.result.origin).toBe('local-model');
    expect(done.result.sentences[0]?.citation?.chunkId).toBe(ohmChunk.id);
    expect(events.filter((e) => e.type === 'token')).toEqual([
      {
        type: 'token',
        text: 'At constant temperature, current is proportional to potential difference.',
        origin: 'local-model',
      },
    ]);
  });

  it('never reports local-model when backend fell back to cached answers', async () => {
    const serverFallback: TutorAskResponse = {
      kind: 'answer',
      chapter_id: 1,
      origin: 'cached',
      mode: 'standard',
      format: 'paragraph',
      sentences: [{ text: 'Fallback answer.', citation: null }],
      available_modes: ['standard'],
      reason: null,
      retrieval: { searched: sampleChunks.length, used: [] },
      fallback_reason: 'Ollama unavailable',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify(serverFallback), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      ),
    );

    const tutor = new LocalModelTutor(1, sampleChunks, samplePack.answers, localStatus);
    const events = await collect(tutor.ask("Explain Ohm's law"));
    const token = events.find((e) => e.type === 'token');
    expect(token?.type === 'token' && token.origin).toBe('cached');
    const done = events.at(-1);
    expect(done?.type === 'done' && done.result.kind === 'answer' && done.result.origin).toBe(
      'cached',
    );
  });

  it('uses browser MiniSearch cached fallback when offline and when backend returns 503', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ detail: 'Ollama unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const tutor = new LocalModelTutor(1, sampleChunks, samplePack.answers, localStatus);

    // Offline uses browser MiniSearch + cached answers directly without hitting server.
    useNetwork.getState().setDemo('offline');
    const offlineEvents = await collect(tutor.ask('What is Ohm’s law?'));
    expect(fetchMock).not.toHaveBeenCalled();
    const offlineDone = offlineEvents.at(-1);
    expect(
      offlineDone?.type === 'done' &&
        offlineDone.result.kind === 'answer' &&
        offlineDone.result.origin,
    ).toBe('cached');

    // Online 503 falls back to cached answer when a match exists.
    useNetwork.getState().setDemo('online');
    const errEvents = await collect(tutor.ask('What is Ohm’s law?'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const errDone = errEvents.at(-1);
    expect(
      errDone?.type === 'done' && errDone.result.kind === 'answer' && errDone.result.origin,
    ).toBe('cached');

    // Online 503 with NO cached answers throws the honest unavailability error.
    const noFallbackTutor = new LocalModelTutor(1, sampleChunks, [], localStatus);
    await expect(collect(noFallbackTutor.ask('What is Ohm’s law?'))).rejects.toThrow(
      /Ollama unavailable/,
    );
  });

  it('refuses silent fixture fallback on 503 in production and preserves suggestedActions', async () => {
    useNetwork.getState().setEnvironment('production');
    const ohmChunk = chunkWith('V = IR');
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ detail: 'Ollama unavailable' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      ),
    );
    const prodTutor = new LocalModelTutor(1, sampleChunks, samplePack.answers, localStatus);
    await expect(collect(prodTutor.ask("Explain Ohm's law"))).rejects.toThrow(/Ollama unavailable/);

    const payloadWithTools: TutorAskResponse = {
      kind: 'answer',
      chapter_id: 1,
      origin: 'local-model',
      mode: 'standard',
      format: 'paragraph',
      sentences: [{ text: 'V = IR.', citation: null }],
      available_modes: ['standard', 'simpler'],
      reason: null,
      retrieval: { searched: sampleChunks.length, used: [] },
      fallback_reason: null,
      suggested_actions: [
        { tool: 'open_lesson_section', label: 'Open page 2', page: 2, chunk_id: ohmChunk.id },
        { tool: 'generate_quiz', label: 'Practise quiz' },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify(payloadWithTools), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      ),
    );
    const events = await collect(prodTutor.ask("Explain Ohm's law"));
    const done = events.at(-1);
    expect(done?.type === 'done' && done.result.kind === 'answer').toBe(true);
    if (done?.type === 'done' && done.result.kind === 'answer') {
      expect(done.result.suggestedActions?.map((a) => a.tool)).toEqual([
        'open_lesson_section',
        'generate_quiz',
      ]);
    }
  });
});
