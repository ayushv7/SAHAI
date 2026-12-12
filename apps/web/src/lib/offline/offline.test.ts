import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuizAttempt } from '@saha/shared';
import { connectivity, useNetwork } from '../../stores/network';
import { loadChapterBundle, listChapters } from './chapters';
import type { QueuedItem } from './db';
import { recordAttempt, syncNow, useSync } from './sync';
import { flushQueue, retryDelay, type QueueStore } from './syncQueue';
import { uuid } from './uuid';
import { fakeFetch } from '../../test/fixtures';

const attempt = (n: number): QuizAttempt => ({
  id: `attempt-${n}`,
  chapter_id: 1,
  question_id: 'pd-unit',
  chosen_index: 2,
  correct: true,
  answered_at: `2026-12-11T09:00:0${n}Z`,
});

const item = (n: number, extra: Partial<QueuedItem> = {}): QueuedItem => ({
  id: `attempt-${n}`,
  kind: 'quiz-attempt',
  payload: attempt(n),
  tries: 0,
  notBefore: 0,
  ...extra,
});

function memoryStore(items: QueuedItem[]): QueueStore & { items: Map<string, QueuedItem> } {
  const map = new Map(items.map((i) => [i.id, i]));
  return {
    items: map,
    all: () => Promise.resolve([...map.values()]),
    put: (i) => {
      map.set(i.id, i);
      return Promise.resolve();
    },
    remove: (id) => {
      map.delete(id);
      return Promise.resolve();
    },
  };
}

describe('connectivity', () => {
  const base = { demo: 'online' as const, browserOnline: true, serverReachable: true };

  it('follows the demo switch', () => {
    expect(connectivity(base)).toEqual({ level: 'online', server: true, internet: true });
    expect(connectivity({ ...base, demo: 'lan' })).toEqual({
      level: 'lan',
      server: true,
      internet: false,
    });
    expect(connectivity({ ...base, demo: 'offline' })).toEqual({
      level: 'offline',
      server: false,
      internet: false,
    });
  });

  it('uses the real conditions when they are worse than the switch', () => {
    expect(connectivity({ ...base, serverReachable: false }).level).toBe('offline');
    expect(connectivity({ ...base, browserOnline: false }).level).toBe('offline');
  });
});

describe('flushQueue', () => {
  it('sends oldest first, one at a time, reporting what is left', async () => {
    const store = memoryStore([item(3), item(1), item(2)]);
    const sent: string[] = [];
    const progress: number[] = [];
    const report = await flushQueue(
      store,
      (i) => {
        sent.push(i.id);
        return Promise.resolve('accepted');
      },
      { onProgress: (n) => progress.push(n) },
    );
    expect(sent).toEqual(['attempt-1', 'attempt-2', 'attempt-3']);
    expect(progress).toEqual([2, 1, 0]);
    expect(report).toEqual({ sent: 3, rejected: 0, interrupted: false, remaining: 0 });
    expect(store.items.size).toBe(0);
  });

  it('stops at the first network failure and backs that item off', async () => {
    const store = memoryStore([item(1), item(2)]);
    const report = await flushQueue(store, () => Promise.reject(new Error('down')), {
      now: () => 1000,
    });
    expect(report).toMatchObject({ sent: 0, interrupted: true, remaining: 2 });
    expect(store.items.get('attempt-1')).toMatchObject({
      tries: 1,
      notBefore: 1000 + retryDelay(1),
    });
    expect(store.items.get('attempt-2')?.tries).toBe(0);
  });

  it('drops items the server rejects and skips ones still backing off', async () => {
    const store = memoryStore([item(1), item(2, { notBefore: 5000 })]);
    const report = await flushQueue(store, () => Promise.resolve('rejected'), { now: () => 1000 });
    expect(report).toMatchObject({ sent: 0, rejected: 1, remaining: 1 });
    expect([...store.items.keys()]).toEqual(['attempt-2']);
  });

  it('caps the retry delay at one minute', () => {
    expect([0, 1, 2, 10].map(retryDelay)).toEqual([1000, 2000, 4000, 60_000]);
  });
});

describe('device storage and sync', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch()));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('serves the saved chapter, tutor and quiz when offline', async () => {
    const online = await loadChapterBundle(1);
    expect(online.from).toBe('network');
    useNetwork.getState().setDemo('offline');
    const offline = await loadChapterBundle(1);
    expect(offline).toMatchObject({ from: 'device', chapter: { id: 1 } });
    expect(offline.quiz.questions).toHaveLength(10);
    expect(offline.tutor.answers).toHaveLength(12);
    expect((await listChapters()).from).toBe('device');
  });

  it('explains when a chapter was never saved', async () => {
    useNetwork.getState().setDemo('offline');
    await expect(loadChapterBundle(1)).rejects.toThrow(/not been opened on this device/);
  });

  it('marks the server unreachable when requests fail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await expect(loadChapterBundle(1)).rejects.toThrow(/not been opened/);
    expect(useNetwork.getState().serverReachable).toBe(false);
  });

  it('queues answers while offline and drains them when back', async () => {
    useNetwork.getState().setDemo('offline');
    await recordAttempt(attempt(1));
    await recordAttempt(attempt(2));
    expect(useSync.getState().pending).toBe(2);
    expect(fetch).not.toHaveBeenCalled();

    useNetwork.getState().setDemo('online');
    expect(await syncNow()).toBe(2);
    expect(useSync.getState()).toMatchObject({ pending: 0, syncing: false });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('makes RFC 4122 v4 ids without a secure context', () => {
    expect(uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuid()).not.toBe(uuid());
  });
});
