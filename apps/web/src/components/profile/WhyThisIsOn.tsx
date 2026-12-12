import { useId } from 'react';
import { Link } from 'react-router';
import { M3Select } from '../../design-system/material3/components';
import type { Support, SupportId } from '../../lib/alo';
import { useSession, type OverrideLevel } from '../../stores/session';
import { useProfile } from '../../stores/settings';

type Overrides = Partial<Record<SupportId, boolean>>;

function without(set: Overrides | undefined, id: SupportId): Overrides {
  return Object.fromEntries(Object.entries(set ?? {}).filter(([key]) => key !== id));
}

/** Shows which supports are on here and why, with a switch to override each one. */
export function WhyThisIsOn({
  supports,
  open = false,
  lessonId,
}: {
  supports: Support[];
  open?: boolean;
  /** Offers "this lesson only" when set. */
  lessonId?: number;
}) {
  const id = useId();
  const profile = useProfile();
  const session = useSession();
  const level: OverrideLevel =
    lessonId === undefined && session.level === 'lesson' ? 'saved' : session.level;
  const onCount = supports.filter((s) => s.on).length;
  const ordered = [...supports].sort((a, b) => Number(b.on) - Number(a.on));
  const key = String(lessonId);

  /** Writes to the chosen level; "Automatic" (undefined) clears the choice at every level. */
  const setOverride = (support: Support, value: boolean | undefined) => {
    const lessons = { ...profile.lessonOverrides };
    if (lessonId !== undefined) lessons[key] = without(lessons[key], support.id);
    const saved = without(profile.overrides, support.id);
    const temp = without(session.overrides, support.id);
    if (value !== undefined) {
      if (level === 'saved') saved[support.id] = value;
      if (level === 'lesson') lessons[key] = { ...lessons[key], [support.id]: value };
      if (level === 'session') temp[support.id] = value;
    }
    profile.update({ overrides: saved, lessonOverrides: lessons });
    session.setOverrides(temp);
  };

  return (
    <details className="why" open={open}>
      <summary>
        Why this is on <span className="why__count">({onCount} on)</span>
      </summary>
      <p className="field__hint">
        SAHA chooses these from your <Link to="/profile">pathways</Link>, quiz results, network and
        device. Your own choice always wins.
      </p>
      <M3Select
        id={`${id}-level`}
        label="Keep my changes"
        value={level}
        options={[
          { value: 'saved', label: 'Always' },
          ...(lessonId !== undefined ? [{ value: 'lesson', label: 'For this lesson only' }] : []),
          { value: 'session', label: 'Until I close SAHA' },
        ]}
        onChange={(next) => {
          session.setLevel(next === 'lesson' || next === 'session' ? next : 'saved');
        }}
      />
      <ul className="why__list" aria-label="Supports on this screen">
        {ordered.map((s) => (
          <li key={s.id} className={s.on ? 'why__item why__item--on' : 'why__item'}>
            <div>
              <strong>{s.label}</strong>
              <span className="why__state">{s.on ? ' · On' : ' · Off'}</span>
              {s.reasons.length > 0 ? (
                <ul className="why__reasons">
                  {s.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              ) : (
                <p className="why__reasons">Not needed by your pathways.</p>
              )}
            </div>
            <div className="why__actions">
              <button
                type="button"
                className="chip chip--mode"
                aria-pressed={s.on}
                aria-label={`${s.label}: ${s.on ? 'on' : 'off'}`}
                onClick={() => {
                  setOverride(s, !s.on);
                }}
              >
                {s.on ? 'On' : 'Off'}
              </button>
              {s.overridden && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setOverride(s, undefined);
                  }}
                >
                  Automatic<span className="visually-hidden"> for {s.label}</span>
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
