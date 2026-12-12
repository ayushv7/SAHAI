import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { SlidersHorizontal, X } from 'lucide-react';
import type {
  AdaptiveHistoryItem,
  AdaptiveProperty,
  AdaptiveTuneResponse,
  SensoryLevel,
} from '@saha/shared';
import { api } from '../../lib/api';
import { useAnnouncer } from '../../stores/announcer';
import { sensoryPropertyOrderForPathways, useSettings } from '../../stores/settings';

const PROPERTY_COPY: Record<
  AdaptiveProperty,
  { label: string; scaleHint: string; oppositeDown: string; oppositeUp: string }
> = {
  text: {
    label: 'text size',
    scaleHint: '1 = uncomfortable, 3 = okay, 5 = just right',
    oppositeDown: 'Try smaller',
    oppositeUp: 'Try larger',
  },
  highlight: {
    label: 'highlight brightness',
    scaleHint: '1 = distracting/hard to see, 5 = comfortable',
    oppositeDown: 'Try softer highlight',
    oppositeUp: 'Try stronger highlight',
  },
  contrast: {
    label: 'contrast & glare',
    scaleHint: '1 = harsh/hard to read, 5 = comfortable',
    oppositeDown: 'Try softer paper',
    oppositeUp: 'Try crisper contrast',
  },
};

function profileLabel(pathways: readonly string[]): string {
  if (pathways.includes('focus')) return 'Focus & sensory profile';
  if (pathways.includes('low-vision')) return 'Low-vision profile';
  if (pathways.includes('reading')) return 'Reading profile';
  if (pathways.includes('deaf-hoh')) return 'Captions & reading profile';
  return 'Comfort profile';
}

function localFallbackTune(
  prop: AdaptiveProperty,
  currentLevel: SensoryLevel,
  rating: SensoryLevel,
  pathways: readonly string[],
  preferredDirection?: -1 | 1 | null,
): AdaptiveTuneResponse {
  const dir: -1 | 1 =
    preferredDirection ??
    (pathways.includes('focus') && prop !== 'text'
      ? currentLevel > 1
        ? -1
        : 1
      : pathways.includes('low-vision')
        ? currentLevel < 5
          ? 1
          : -1
        : currentLevel < 3
          ? 1
          : -1);
  if (rating >= 4) {
    return {
      property: prop,
      new_level: currentLevel,
      direction: dir,
      settled: rating === 5,
      reason: `Kept ${PROPERTY_COPY[prop].label} at level ${currentLevel}/5.`,
      origin: 'profile-rule',
    };
  }
  const step = rating === 1 ? 2 : 1;
  let next = currentLevel + dir * step;
  let finalDir = dir;
  if (next < 1 || next > 5) {
    finalDir = dir === 1 ? -1 : 1;
    next = Math.max(1, Math.min(5, currentLevel + finalDir * step));
  }
  if (next === currentLevel) {
    finalDir = currentLevel === 5 ? -1 : 1;
    next = Math.max(1, Math.min(5, currentLevel + finalDir));
  }
  return {
    property: prop,
    new_level: next as SensoryLevel,
    direction: finalDir,
    settled: false,
    reason: `Adjusted ${PROPERTY_COPY[prop].label} to level ${next}/5 locally based on your profile.`,
    origin: 'profile-rule',
  };
}

/**
 * Adaptive 15-second sensory comfort check-in companion.
 * Asks learners (especially autism / focus / reading / low-vision profiles) to rate 1..5 on
 * text size, highlight emphasis, or contrast and adapts site tokens via local AI.
 */
export function ComfortCheckIn() {
  const id = useId();
  const { pathname } = useLocation();
  const announce = useAnnouncer((s) => s.announce);

  const onboarded = useSettings((s) => s.onboarded);
  const pathways = useSettings((s) => s.pathways);
  const textLevel = useSettings((s) => s.textLevel);
  const highlightLevel = useSettings((s) => s.highlightLevel);
  const contrastLevel = useSettings((s) => s.contrastLevel);
  const enabled = useSettings((s) => s.adaptiveCheckinEnabled);
  const intervalS = useSettings((s) => s.adaptiveCheckinIntervalS);
  const sensorySettled = useSettings((s) => s.sensorySettled);
  const sensoryDirections = useSettings((s) => s.sensoryDirections);
  const sensoryHistory = useSettings((s) => s.sensoryHistory);
  const update = useSettings((s) => s.update);

  const [open, setOpen] = useState(false);
  const [activeProp, setActiveProp] = useState<AdaptiveProperty>('text');
  const [busy, setBusy] = useState(false);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);
  const [lastAppliedDir, setLastAppliedDir] = useState<-1 | 1 | null>(null);
  const [lastRating, setLastRating] = useState<SensoryLevel | null>(null);
  const cursorRef = useRef(0);

  const order = useMemo(() => sensoryPropertyOrderForPathways(pathways), [pathways]);
  const unresolvedProps = useMemo(
    () => order.filter((p) => !sensorySettled[p]),
    [order, sensorySettled],
  );
  const allSettled = unresolvedProps.length === 0;

  const isLearningRoute =
    pathname.startsWith('/learn') ||
    pathname.startsWith('/classroom') ||
    pathname.startsWith('/pathways') ||
    pathname === '/profile';

  const pickNextProperty = useCallback((): AdaptiveProperty => {
    const pool = unresolvedProps.length > 0 ? unresolvedProps : order;
    const idx = cursorRef.current % pool.length;
    cursorRef.current += 1;
    return pool.at(idx) ?? 'text';
  }, [order, unresolvedProps]);

  // Real periodic check-in every ~15 seconds while learning until comfort points are settled.
  useEffect(() => {
    if (!onboarded || !enabled || !isLearningRoute || allSettled || open) return undefined;
    const delayMs = Math.max(3, intervalS) * 1000;
    const timer = window.setTimeout(() => {
      const nextProp = pickNextProperty();
      setActiveProp(nextProp);
      setLastAppliedDir(null);
      setLastFeedback(null);
      setOpen(true);
      announce(
        `Comfort check: rate ${PROPERTY_COPY[nextProp].label} from 1 to 5 if you would like an adjustment.`,
      );
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [
    allSettled,
    announce,
    enabled,
    intervalS,
    isLearningRoute,
    onboarded,
    open,
    pickNextProperty,
  ]);

  // Allow Profile/Settings ("Check comfort now") to trigger an immediate check-in.
  useEffect(() => {
    const onTrigger = (evt: Event) => {
      const detail = (evt as CustomEvent<{ property?: AdaptiveProperty } | null | undefined>)
        .detail;
      const chosen = detail?.property ?? pickNextProperty();
      setActiveProp(chosen);
      setLastAppliedDir(null);
      setLastFeedback(null);
      setOpen(true);
    };
    window.addEventListener('saha:open-comfort-checkin', onTrigger);
    return () => {
      window.removeEventListener('saha:open-comfort-checkin', onTrigger);
    };
  }, [pickNextProperty]);

  const levelFor = (prop: AdaptiveProperty): SensoryLevel =>
    prop === 'text' ? textLevel : prop === 'highlight' ? highlightLevel : contrastLevel;

  const applyTuning = async (rating: SensoryLevel, preferredDirection?: -1 | 1 | null) => {
    const currentLevel = levelFor(activeProp);
    setBusy(true);
    let result: AdaptiveTuneResponse;
    try {
      result = await api.tuneComfort({
        property: activeProp,
        current_level: currentLevel,
        rating,
        pathways,
        preferred_direction: preferredDirection ?? null,
        history: sensoryHistory.slice(-10),
      });
    } catch {
      result = localFallbackTune(activeProp, currentLevel, rating, pathways, preferredDirection);
    } finally {
      setBusy(false);
    }

    const levelPatch =
      activeProp === 'text'
        ? { textLevel: result.new_level }
        : activeProp === 'highlight'
          ? { highlightLevel: result.new_level }
          : { contrastLevel: result.new_level };

    const historyItem: AdaptiveHistoryItem = {
      property: activeProp,
      level: currentLevel,
      rating,
      applied_level: result.new_level,
    };

    update({
      ...levelPatch,
      sensoryDirections: { ...sensoryDirections, [activeProp]: result.direction },
      sensorySettled: { ...sensorySettled, [activeProp]: result.settled },
      sensoryHistory: [...sensoryHistory.slice(-11), historyItem],
    });

    setLastFeedback(result.reason);
    setLastAppliedDir(result.direction);
    setLastRating(rating);
    announce(result.reason);

    if (result.settled || rating >= 4) {
      window.setTimeout(() => {
        setOpen(false);
      }, 1400);
    }
  };

  if (!open) return null;

  const copy = PROPERTY_COPY[activeProp];
  const currentLevel = levelFor(activeProp);

  return (
    <aside className="comfort-checkin" role="region" aria-labelledby={`${id}-title`}>
      <div className="comfort-checkin__head">
        <p id={`${id}-title`} className="comfort-checkin__eyebrow">
          <SlidersHorizontal size={15} aria-hidden="true" /> {profileLabel(pathways)}
        </p>
        <button
          type="button"
          className="icon-button comfort-checkin__close"
          aria-label="Close comfort check-in"
          onClick={() => {
            setOpen(false);
          }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <p className="comfort-checkin__question">
        Is the current <strong>{copy.label}</strong> (level {currentLevel}/5) comfortable right now?
      </p>
      <p className="field__hint">{copy.scaleHint}</p>

      <div
        className="comfort-checkin__ratings"
        role="group"
        aria-label={`Rate ${copy.label} 1 to 5`}
      >
        {([1, 2, 3, 4, 5] as const).map((score) => (
          <button
            key={score}
            type="button"
            className={`button button--compact comfort-checkin__score${
              lastRating === score ? ' is-selected' : ' button--secondary'
            }`}
            disabled={busy}
            onClick={() => void applyTuning(score)}
          >
            {score}
          </button>
        ))}
      </div>

      {lastFeedback && (
        <p className="comfort-checkin__feedback" role="status">
          {lastFeedback}
        </p>
      )}

      <div className="comfort-checkin__actions">
        {lastAppliedDir !== null && lastRating !== null && lastRating < 4 && (
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => void applyTuning(lastRating, lastAppliedDir === 1 ? -1 : 1)}
          >
            {lastAppliedDir === 1 ? copy.oppositeDown : copy.oppositeUp}
          </button>
        )}
        <button
          type="button"
          className="link-button"
          onClick={() => {
            update({ adaptiveCheckinEnabled: false });
            setOpen(false);
            announce('Comfort check-ins paused. Turn them back on any time in Profile.');
          }}
        >
          Pause check-ins
        </button>
      </div>
    </aside>
  );
}
