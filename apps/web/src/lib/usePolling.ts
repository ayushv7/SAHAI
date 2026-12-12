import { useEffect } from 'react';

/** Calls `tick` every `intervalMs` while the page is visible. */
export function usePolling(tick: () => void, intervalMs: number, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') tick();
    }, intervalMs);
    return () => {
      window.clearInterval(id);
    };
  }, [tick, intervalMs, enabled]);
}
