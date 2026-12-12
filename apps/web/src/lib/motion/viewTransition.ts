import { flushSync } from 'react-dom';
import type { MotionLevel } from '.';

/**
 * Runs a state change inside the View Transitions API so the page morphs to its new look.
 * Falls back to an instant change when motion is Off or the browser lacks the API.
 */
export function withViewTransition(level: MotionLevel, change: () => void): void {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (level === 'off' || typeof doc.startViewTransition !== 'function') {
    change();
    return;
  }
  doc.startViewTransition(() => {
    flushSync(change);
  });
}
