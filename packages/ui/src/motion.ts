/**
 * SAHA's motion system (SPEC "Motion"). Three levels:
 * - full: everything below;
 * - reduced: fades only (no movement, scaling or drawing);
 * - off: instant.
 * Off by default when the device asks for reduced motion or the Focus & sensory pathway is on;
 * the learner's own Motion setting always wins.
 */

export type MotionLevel = 'full' | 'reduced' | 'off';
export type MotionSetting = 'auto' | MotionLevel;

/** Durations in ms: micro (press), small (hover, fade), medium (enter), large (page, sheet). */
export const DURATION = { xs: 120, sm: 200, md: 320, lg: 480 } as const;
export const EASE_OUT = [0.16, 1, 0.3, 1] as const;
export const EASE_IN = [0.7, 0, 0.84, 0] as const;
/** The one spring, for things that move into place (sheets, indicators, lifts). */
export const SPRING = { type: 'spring', stiffness: 380, damping: 30 } as const;
/** Gap between list items entering one after another. */
export const STAGGER_S = 0.04;

/** Pure: which level applies. `noMotion` is ALO's "No motion" support (pathway, device, override). */
export function motionLevel(setting: MotionSetting, noMotion: boolean): MotionLevel {
  if (setting !== 'auto') return setting;
  return noMotion ? 'off' : 'full';
}

/** Seconds for a duration token at a level: off is instant. */
export function seconds(level: MotionLevel, ms: number): number {
  return level === 'off' ? 0 : ms / 1000;
}

/**
 * For imperative code (scrolling, typing out answers): true unless motion is Full. Reads the level
 * the shell mirrors onto <html data-motion>, falling back to the system setting.
 */
export function reducedMotion(): boolean {
  const level = document.documentElement.dataset.motion;
  if (level) return level !== 'full';
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
