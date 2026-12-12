import { useEffect } from 'react';
import { useSupports } from '../alo/useSupports';
import { useAnnouncer } from '../../stores/announcer';
import { useSettings } from '../../stores/settings';
import { describeElement, narrationTarget } from './pointerNarration';
import { getSpeechEngine } from './useReadAloud';
import type { SpeechEngine } from './engine';

export const THROTTLE_MS = 150;
export const DWELL_MS = 250;
const DOUBLE_TAP_MS = 350;
const CONTROLS = 'a[href], button, input, select, textarea, summary, [role], [contenteditable]';

/** Alt+Shift+P: free in NVDA, JAWS and VoiceOver default key maps. */
export function isToggleKey(e: KeyboardEvent): boolean {
  return e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyP';
}

/**
 * Speaks what is under the pointer (and what gets focus) after a short dwell. Never uses aria-live,
 * so it does not double up with a screen reader's own speech. Mounted once in AppShell.
 */
export function usePointerNarration(engine: SpeechEngine = getSpeechEngine()): void {
  const supports = useSupports('chapter');
  const on = supports.on('pointer-narration');
  const touch = on && supports.on('explore-by-touch');
  const rate = useSettings((s) => s.speechRate);
  const voiceURI = useSettings((s) => s.voiceURI);
  const overrides = useSettings((s) => s.overrides);
  const update = useSettings((s) => s.update);
  const announce = useAnnouncer((s) => s.announce);

  // The shortcut works whether narration is on or off.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isToggleKey(e)) return;
      e.preventDefault();
      update({ overrides: { ...overrides, 'pointer-narration': !on } });
      announce(on ? 'Pointer narration off.' : 'Pointer narration on.');
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [on, overrides, update, announce]);

  useEffect(() => {
    if (!on) return;
    let last: Element | null = null;
    let lastMore: string | null = null;
    let lastMove = -Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastTap = -Infinity;
    let lastPointer = '';
    let activating = false;
    // Only our own speech is cut off when the pointer moves; read-aloud and the audio quiz go on.
    let ours = false;
    const say = (text: string) => {
      ours = true;
      const done = () => {
        ours = false;
      };
      engine.speak(text, { rate, voiceURI, onEnd: done, onError: done });
    };
    const stopOurs = () => {
      if (ours) engine.cancel();
      ours = false;
    };

    const consider = (start: Element | null) => {
      const target = narrationTarget(start);
      if (target === last) return;
      clearTimeout(timer);
      stopOurs();
      last = target;
      lastMore = null;
      if (!target) return;
      timer = setTimeout(() => {
        const { text, more } = describeElement(target);
        lastMore = more;
        say(text);
      }, DWELL_MS);
    };

    // Throttled with a trailing call, so the place the pointer stops is always announced.
    let pending: Element | null = null;
    let trailing: ReturnType<typeof setTimeout> | undefined;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch' && !touch) return;
      pending = e.target instanceof Element ? e.target : null;
      const wait = THROTTLE_MS - (performance.now() - lastMove);
      if (wait <= 0) {
        lastMove = performance.now();
        consider(pending);
      } else {
        trailing ??= setTimeout(() => {
          trailing = undefined;
          lastMove = performance.now();
          consider(pending);
        }, wait);
      }
    };
    const onFocus = (e: FocusEvent) => {
      consider(e.target instanceof Element ? e.target : null);
    };
    const onLeave = () => {
      consider(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearTimeout(timer);
        engine.cancel();
      } else if (e.key === 'Enter' && lastMore) {
        // Only when focus is not on a control, so Enter keeps its normal meaning there.
        const active = document.activeElement;
        if (active && active !== document.body && active.matches(CONTROLS)) return;
        say(lastMore);
        lastMore = null;
      }
    };
    // Explore by touch: a single tap only announces; a double tap activates what was announced.
    const onPointerUp = (e: PointerEvent) => {
      if (!touch || e.pointerType !== 'touch') return;
      const now = performance.now();
      if (now - lastTap < DOUBLE_TAP_MS && last instanceof HTMLElement) {
        activating = true;
        last.click();
        activating = false;
        lastTap = -Infinity;
      } else {
        lastTap = now;
        consider(e.target instanceof Element ? e.target : null);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      lastPointer = e.pointerType;
    };
    const onClick = (e: MouseEvent) => {
      if (touch && !activating && lastPointer === 'touch') {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const root = document.documentElement;
    if (touch) root.style.touchAction = 'none';
    document.addEventListener('pointerover', onMove);
    document.addEventListener('pointermove', onMove);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('pointerleave', onLeave);
    root.addEventListener('mouseleave', onLeave);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('click', onClick, true);
    return () => {
      clearTimeout(timer);
      clearTimeout(trailing);
      stopOurs();
      root.style.touchAction = '';
      document.removeEventListener('pointerover', onMove);
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('pointerleave', onLeave);
      root.removeEventListener('mouseleave', onLeave);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('click', onClick, true);
    };
  }, [on, touch, rate, voiceURI, engine]);
}
