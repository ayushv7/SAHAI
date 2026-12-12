import { motionLevel, type MotionLevel } from '@saha/ui/motion';
import { usePrefs } from '../stores/prefs';

/** The teacher's Motion setting, else Off when the device asks for reduced motion. */
export function useMotionLevel(): MotionLevel {
  const setting = usePrefs((s) => s.motion);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return motionLevel(setting, reduce);
}
