import { create } from 'zustand';
import type { QuizAttempt } from '@saha/shared';
import { api } from '../api';
import { wait } from '../tutor/stream';
import { connectivity, useNetwork } from '../../stores/network';
import { database } from './db';
import { flushQueue, type QueueStore } from './syncQueue';

interface SyncStore {
  pending: number;
  syncing: boolean;
  /** Bumps whenever attempts change, so views re-read them. */
  version: number;
  set: (patch: Partial<Omit<SyncStore, 'set'>>) => void;
}

export const useSync = create<SyncStore>()((set) => ({
  pending: 0,
  syncing: false,
  version: 0,
  set: (patch) => {
    set(patch);
  },
}));

const idbQueue: QueueStore = {
  all: async () => (await database()).getAll('queue'),
  put: async (item) => {
    await (await database()).put('queue', item);
  },
  remove: async (id) => {
    await (await database()).delete('queue', id);
  },
};

export async function refreshPending(): Promise<void> {
  const pending = await (await database()).count('queue');
  useSync.getState().set({ pending });
}

/** Saves an answer on this device and queues it for the school server. */
export async function recordAttempt(attempt: QuizAttempt): Promise<void> {
  const db = await database();
  const tx = db.transaction(['attempts', 'queue'], 'readwrite');
  await Promise.all([
    tx.objectStore('attempts').put(attempt),
    tx.objectStore('queue').put({
      id: attempt.id,
      kind: 'quiz-attempt',
      payload: attempt,
      tries: 0,
      notBefore: 0,
    }),
    tx.done,
  ]);
  const { version } = useSync.getState();
  useSync.getState().set({ version: version + 1 });
  await refreshPending();
  void syncNow();
}

export async function attemptsFor(chapterId: number): Promise<QuizAttempt[]> {
  return (await database()).getAllFromIndex('attempts', 'chapter', chapterId);
}

let running: Promise<number> | null = null;

/** Flushes the queue if the school server is reachable. Returns how many items were synced. */
export function syncNow(pauseMs = 0): Promise<number> {
  if (!connectivity(useNetwork.getState()).server) return Promise.resolve(0);
  running ??= (async () => {
    useSync.getState().set({ syncing: true });
    try {
      const report = await flushQueue(
        idbQueue,
        async (item) => {
          const result = await api.syncAttempts([item.payload]);
          return result.accepted.includes(item.id) ? 'accepted' : 'rejected';
        },
        {
          pauseMs,
          wait: (ms) => wait(ms),
          onProgress: (pending) => {
            useSync.getState().set({ pending });
          },
        },
      );
      return report.sent;
    } finally {
      useSync.getState().set({ syncing: false });
      await refreshPending();
      running = null;
    }
  })();
  return running;
}
