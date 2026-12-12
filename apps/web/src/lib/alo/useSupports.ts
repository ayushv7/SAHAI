import { useMemo } from 'react';
import { useConnectivity } from '../../stores/network';
import { useSession } from '../../stores/session';
import { useProfile } from '../../stores/settings';
import {
  decideSupports,
  forContext,
  isOn,
  lessonViewFor,
  type AloInput,
  type Context,
  type Support,
  type SupportId,
} from '.';

type Overrides = AloInput['overrides'];

/** Temporary beats lesson beats saved; ALO's own rules apply where none is set. */
export function resolveOverrides(
  saved: Overrides,
  lesson: Overrides | undefined,
  session: Overrides,
): { overrides: Overrides; overrideLevels: NonNullable<AloInput['overrideLevels']> } {
  const overrideLevels: NonNullable<AloInput['overrideLevels']> = {};
  const overrides: Overrides = {};
  for (const [level, set] of [
    ['saved', saved],
    ['lesson', lesson ?? {}],
    ['session', session],
  ] as const) {
    for (const [id, value] of Object.entries(set) as [keyof Overrides, boolean][]) {
      overrides[id] = value;
      overrideLevels[id] = level;
    }
  }
  return { overrides, overrideLevels };
}

/** What this device can do, read once per render from browser features. */
export function deviceCapabilities(win: Window = window): AloInput['device'] {
  return {
    speechSynthesis: 'speechSynthesis' in win,
    speechRecognition: 'SpeechRecognition' in win || 'webkitSpeechRecognition' in win,
    reducedMotion: win.matchMedia('(prefers-reduced-motion: reduce)').matches,
    narrowScreen: win.innerWidth < 480,
  };
}

export interface Supports {
  all: Support[];
  inContext: Support[];
  on: (id: SupportId) => boolean;
  lessonView: ReturnType<typeof lessonViewFor>;
}

/** ALO's decisions for the current learner, network and device. */
export function useSupports(
  context: Context,
  mastery: AloInput['mastery'] = null,
  lessonId?: number,
  lesson: AloInput['lesson'] = null,
): Supports {
  const pathways = useProfile((s) => s.pathways);
  const saved = useProfile((s) => s.overrides);
  const lessonOverrides = useProfile((s) => s.lessonOverrides);
  const session = useSession((s) => s.overrides);
  const forLesson = lessonId === undefined ? undefined : lessonOverrides[String(lessonId)];
  const { overrides, overrideLevels } = useMemo(
    () => resolveOverrides(saved, forLesson, session),
    [saved, forLesson, session],
  );
  const lessonKey = JSON.stringify(lesson);
  const { internet, server } = useConnectivity();
  const device = deviceCapabilities();
  const deviceKey = JSON.stringify(device);
  const masteryKey = JSON.stringify(mastery);

  return useMemo(() => {
    const all = decideSupports({
      pathways,
      mastery,
      connectivity: { internet, server },
      device,
      overrides,
      overrideLevels,
      lesson,
    });
    return {
      all,
      inContext: forContext(all, context),
      on: (id: SupportId) => isOn(all, id),
      lessonView: lessonViewFor(all),
    };
    // device and mastery are compared by value through their keys.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    pathways,
    overrides,
    overrideLevels,
    internet,
    server,
    deviceKey,
    masteryKey,
    lessonKey,
    context,
  ]);
}
