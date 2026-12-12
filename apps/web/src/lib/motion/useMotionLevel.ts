import { useSupports } from '../alo/useSupports';
import { useProfile } from '../../stores/settings';
import { motionLevel, type MotionLevel } from '@saha/ui/motion';

/** The motion level for this learner: their setting, else ALO's "No motion" decision. */
export function useMotionLevel(): MotionLevel {
  const setting = useProfile((s) => s.motion);
  const noMotion = useSupports('chapter').on('no-motion');
  return motionLevel(setting, noMotion);
}
