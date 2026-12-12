import { useEffect, useState } from 'react';
import { pointAlong, type Point } from '../../lib/diagram/navigation';
import { reducedMotion } from '../../lib/motion';

const DURATION_MS = 320;

/** Animates the focus ring along the wire just followed; jumps under reduced motion. */
export function useFocusRing(path: Point[]): Point {
  const key = path.map((p) => p.join(',')).join(' ');
  const [frame, setFrame] = useState<{ key: string; point: Point } | null>(null);
  const reduce = reducedMotion();
  const animate = !reduce && path.length > 1;

  useEffect(() => {
    if (!animate) return;
    let handle = 0;
    const started = performance.now();
    const step = (now: number) => {
      const t = Math.min((now - started) / DURATION_MS, 1);
      // Ease out so the ring settles on the part.
      setFrame({ key, point: pointAlong(path, 1 - (1 - t) ** 3) });
      if (t < 1) handle = requestAnimationFrame(step);
    };
    handle = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(handle);
    };
    // The path is compared by value through `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, animate]);

  const end = path.at(-1) ?? [0, 0];
  if (!animate) return end;
  // Until the first frame of a new move, hold the ring where the move starts.
  return frame?.key === key ? frame.point : (path[0] ?? end);
}
