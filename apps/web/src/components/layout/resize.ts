/**
 * Moves the divider after pane `index` by `delta` percentage points, keeping every pane at least
 * `min` and the total unchanged. Pure, so the keyboard and the pointer share it.
 */
export function resize(
  sizes: readonly number[],
  index: number,
  delta: number,
  min: number,
): number[] {
  const left = sizes[index];
  const right = sizes[index + 1];
  if (left === undefined || right === undefined) return [...sizes];
  const pair = left + right;
  const nextLeft = Math.min(Math.max(left + delta, min), pair - min);
  const next = [...sizes];
  next[index] = Math.round(nextLeft * 10) / 10;
  next[index + 1] = Math.round((pair - nextLeft) * 10) / 10;
  return next;
}

/** Saved sizes if they still fit this layout, else the defaults. */
export function restoreSizes(saved: string | null, defaults: readonly number[]): number[] {
  if (!saved) return [...defaults];
  try {
    const parsed: unknown = JSON.parse(saved);
    if (
      Array.isArray(parsed) &&
      parsed.length === defaults.length &&
      parsed.every((n) => typeof n === 'number' && n > 0) &&
      Math.abs(parsed.reduce((a: number, b: number) => a + b, 0) - 100) < 0.5
    ) {
      return parsed as number[];
    }
  } catch {
    // Corrupt value: fall back to the defaults.
  }
  return [...defaults];
}
