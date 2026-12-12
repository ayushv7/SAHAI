import { useAnimate } from 'motion/react';
import { useMotionLevel } from '../../lib/motion/useMotionLevel';

/**
 * A gentle two-cycle shake for "not yet" moments (invalid submit, wrong answer). Reduced motion
 * gets a soft fade blink instead; Off does nothing.
 */
export function useShake<T extends Element>() {
  const level = useMotionLevel();
  const [scope, animate] = useAnimate<T>();
  const shake = () => {
    if (level === 'off') return;
    if (level === 'reduced') {
      void animate(scope.current, { opacity: [1, 0.55, 1] }, { duration: 0.32 });
      return;
    }
    void animate(scope.current, { x: [0, -6, 6, -5, 5, 0] }, { duration: 0.42, ease: 'easeInOut' });
  };
  return [scope, shake] as const;
}
