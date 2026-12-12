import { CountUp as BaseCountUp } from '@saha/ui/CountUp';
import { useMotionLevel } from '../../lib/motion/useMotionLevel';

/** CountUp at the learner's motion level. */
export function CountUp({ value }: { value: number }) {
  return <BaseCountUp value={value} level={useMotionLevel()} />;
}
