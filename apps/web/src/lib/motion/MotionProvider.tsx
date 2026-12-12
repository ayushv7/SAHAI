import type { ReactNode } from 'react';
import { MotionLevelProvider } from '@saha/ui/MotionLevelProvider';
import { useMotionLevel } from './useMotionLevel';

/** The student app's motion level: the learner's setting, else ALO's "No motion". */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionLevelProvider level={useMotionLevel()}>{children}</MotionLevelProvider>;
}
