import { useEffect, useState, type PointerEvent } from 'react';
import { useMotionValue, useSpring, type MotionValue } from 'motion/react';
import { SPRING, type MotionLevel } from './motion';

/** Pointer effects only with a real mouse (fine pointer that can hover) and Motion = Full. */
export function usePointerEffects(level: MotionLevel): boolean {
  const [fine, setFine] = useState(
    () => window.matchMedia('(hover: hover) and (pointer: fine)').matches,
  );
  useEffect(() => {
    const media = window.matchMedia('(hover: hover) and (pointer: fine)');
    const update = () => {
      setFine(media.matches);
    };
    media.addEventListener('change', update);
    return () => {
      media.removeEventListener('change', update);
    };
  }, []);
  return fine && level === 'full';
}

/** Where the pointer is within an element, from −1 to 1 on each axis. */
export function relativePointer(
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  x: number,
  y: number,
): [number, number] {
  const clamp = (v: number) => Math.min(Math.max(v, -1), 1);
  return [
    clamp(((x - rect.left) / rect.width) * 2 - 1),
    clamp(((y - rect.top) / rect.height) * 2 - 1),
  ];
}

export interface PointerMotion {
  style: {
    rotateX?: MotionValue<number>;
    rotateY?: MotionValue<number>;
    x?: MotionValue<number>;
    y?: MotionValue<number>;
  };
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: () => void;
}

const NONE: PointerMotion = {
  style: {},
  onPointerMove: () => undefined,
  onPointerLeave: () => undefined,
};

/** Cards tilt up to `degrees` toward the pointer, and settle back when it leaves. */
export function useTilt(enabled: boolean, degrees = 2): PointerMotion {
  const rx = useSpring(useMotionValue(0), SPRING);
  const ry = useSpring(useMotionValue(0), SPRING);
  if (!enabled) return NONE;
  return {
    style: { rotateX: rx, rotateY: ry },
    onPointerMove: (event) => {
      const [px, py] = relativePointer(
        event.currentTarget.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      );
      rx.set(-py * degrees);
      ry.set(px * degrees);
    },
    onPointerLeave: () => {
      rx.set(0);
      ry.set(0);
    },
  };
}

/** Primary buttons lean a few pixels toward the pointer (a "magnetic" pull). */
export function useMagnetic(enabled: boolean, pull = 4): PointerMotion {
  const x = useSpring(useMotionValue(0), SPRING);
  const y = useSpring(useMotionValue(0), SPRING);
  if (!enabled) return NONE;
  return {
    style: { x, y },
    onPointerMove: (event) => {
      const [px, py] = relativePointer(
        event.currentTarget.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      );
      x.set(px * pull);
      y.set(py * pull);
    },
    onPointerLeave: () => {
      x.set(0);
      y.set(0);
    },
  };
}
