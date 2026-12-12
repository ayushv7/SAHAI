import type { QueuedItem } from './db';

export interface QueueStore {
  all: () => Promise<QueuedItem[]>;
  put: (item: QueuedItem) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

/** accepted/rejected: the server answered, so the item leaves the queue. Throws if unreachable. */
export type Send = (item: QueuedItem) => Promise<'accepted' | 'rejected'>;

export interface FlushReport {
  sent: number;
  rejected: number;
  /** True when a send failed (server unreachable); the rest wait for the next flush. */
  interrupted: boolean;
  remaining: number;
}

/** Retry delay after `tries` failures: 2s, 4s, 8s … capped at one minute. */
export function retryDelay(tries: number): number {
  return Math.min(1000 * 2 ** tries, 60_000);
}

interface FlushOptions {
  now?: () => number;
  /** Called after each item leaves the queue, with how many are left. */
  onProgress?: (remaining: number) => void;
  /** Pause between sends, so people can watch the queue drain. */
  pauseMs?: number;
  wait?: (ms: number) => Promise<void>;
}

/** Sends queued items one at a time, oldest first, stopping at the first network failure. */
export async function flushQueue(
  store: QueueStore,
  send: Send,
  { now = Date.now, onProgress, pauseMs = 0, wait }: FlushOptions = {},
): Promise<FlushReport> {
  const items = (await store.all()).sort((a, b) =>
    a.payload.answered_at.localeCompare(b.payload.answered_at),
  );
  let remaining = items.length;
  let sent = 0;
  let rejected = 0;
  for (const item of items) {
    if (item.notBefore > now()) continue;
    let outcome: 'accepted' | 'rejected';
    try {
      outcome = await send(item);
    } catch {
      await store.put({
        ...item,
        tries: item.tries + 1,
        notBefore: now() + retryDelay(item.tries + 1),
      });
      return { sent, rejected, interrupted: true, remaining };
    }
    await store.remove(item.id);
    remaining -= 1;
    if (outcome === 'accepted') sent += 1;
    else rejected += 1;
    onProgress?.(remaining);
    if (pauseMs > 0 && remaining > 0 && wait) await wait(pauseMs);
  }
  return { sent, rejected, interrupted: false, remaining };
}
