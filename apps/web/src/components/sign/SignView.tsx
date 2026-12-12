import { useEffect, useId, useState } from 'react';
import type { SignToken, TranscriptLine } from '@saha/shared';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { useMotionLevel } from '../../lib/motion/useMotionLevel';
import { useSettings } from '../../stores/settings';
import { M3Checkbox, M3Select } from '../../design-system/material3/components';
import { ErrorState, Loading } from '../Status';

export const SIGN_LABEL = 'Experimental sign view (machine-generated) — may be inaccurate.';
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5] as const;
const LETTER_MS = 450;
const WORD_MS = 900;

/**
 * The line to sign: finished lines only, one behind the newest so it is stable. Once the class
 * has ended, the last line too. Partial captions never reach this.
 */
export function lineToSign(
  lines: readonly TranscriptLine[],
  ended: boolean,
): TranscriptLine | null {
  return lines.at(ended ? -1 : -2) ?? null;
}

/** Glosses are A–Z, 0–9 and hyphens (checked by the server); hyphens are not spelled. */
function letters(gloss: string): string[] {
  return gloss.match(/[A-Z0-9]/g) ?? [];
}

interface Step {
  token: SignToken;
  letter: string | null;
}

/** Each step shows one word or one fingerspelled letter. */
export function steps(tokens: readonly SignToken[]): Step[] {
  return tokens.flatMap<Step>((token) =>
    token.fingerspell
      ? letters(token.gloss).map((letter) => ({ token, letter }))
      : [{ token, letter: null }],
  );
}

function Player({ tokens, speed }: { tokens: SignToken[]; speed: number }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const all = steps(tokens);
  const step = all[Math.min(index, all.length - 1)];

  useEffect(() => {
    if (!playing || !step || step.token.clip_url) return;
    const timer = setTimeout(
      () => {
        setIndex((i) => (i + 1 < all.length ? i + 1 : i));
      },
      (step.letter ? LETTER_MS : WORD_MS) / speed,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [playing, step, speed, all.length]);

  if (!step) return null;
  return (
    <div className="sign-view__stage">
      {step.token.clip_url ? (
        <video
          key={step.token.clip_url}
          src={step.token.clip_url}
          muted
          playsInline
          autoPlay={playing}
          aria-label={`Clip for ${step.token.gloss}`}
          ref={(video) => {
            if (video) video.playbackRate = speed;
          }}
          onEnded={() => {
            setIndex((i) => (i + 1 < all.length ? i + 1 : i));
          }}
        />
      ) : (
        <p className="sign-view__letter" aria-hidden="true">
          {step.letter ?? step.token.gloss}
        </p>
      )}
      <p className="field__hint">
        {step.letter ? `Fingerspelling ${step.token.gloss}` : step.token.gloss}
      </p>
      <button
        type="button"
        className="button button--secondary"
        onClick={() => {
          if (!playing && index >= all.length - 1) setIndex(0);
          setPlaying(!playing);
        }}
      >
        {playing ? 'Pause' : 'Play'}
      </button>
    </div>
  );
}

/** Still keyframes with gloss text, for Motion Off: nothing moves. */
function Stills({ tokens }: { tokens: SignToken[] }) {
  return (
    <ol className="sign-view__stills">
      {tokens.map((t, i) => (
        <li key={`${t.gloss}-${i}`}>
          {t.gloss}
          {t.fingerspell ? ` (fingerspelled: ${letters(t.gloss).join('-')})` : ' (clip)'}
        </li>
      ))}
    </ol>
  );
}

/** Beside the captions, never over them. Labelled experimental on every render. */
export function SignView({ lines, ended }: { lines: readonly TranscriptLine[]; ended: boolean }) {
  const id = useId();
  const motion = useMotionLevel();
  const language = useSettings((s) => s.signLanguage);
  const [speed, setSpeed] = useState(1);
  const [showGloss, setShowGloss] = useState(true);
  const line = lineToSign(lines, ended);
  const { state, reload } = useAsync(
    (signal) => (line ? api.signGloss(line.text, language, signal) : Promise.resolve(null)),
    `sign-${language ?? 'school'}-${line?.seq ?? 'none'}`,
  );

  return (
    <section className="sign-view" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Sign view</h2>
      <p className="sign-view__label">
        <strong>{SIGN_LABEL}</strong> It is not an interpreter. Recorded clips from a qualified
        signer are the trusted version.
      </p>
      {!line && <p>Signing starts after the teacher’s first two lines.</p>}
      {line && state.status === 'loading' && <Loading label="Preparing signs…" />}
      {line && state.status === 'error' && (
        <ErrorState
          title="Could not prepare signs for this line."
          error={state.error}
          onRetry={reload}
        />
      )}
      {line && state.status === 'success' && state.data && (
        <>
          <p className="field__hint">
            {state.data.language.toUpperCase()} ·{' '}
            {state.data.glossed_by === 'local-model'
              ? 'Gloss by the local AI (unvalidated).'
              : 'English word order: no gloss model on the server.'}{' '}
            Words without a teacher-verified clip are fingerspelled.
          </p>
          {motion === 'off' ? (
            <Stills tokens={state.data.tokens} />
          ) : (
            <Player key={line.seq} tokens={state.data.tokens} speed={speed} />
          )}
          {showGloss && (
            <p className="sign-view__gloss">
              Gloss: {state.data.tokens.map((t) => t.gloss).join(' ')}
            </p>
          )}
        </>
      )}
      <div className="choice-list">
        <M3Select
          id={`${id}-speed`}
          label="Speed"
          value={String(speed)}
          options={SPEEDS.map((s) => ({ value: String(s), label: `${s}×` }))}
          onChange={(val) => {
            setSpeed(Number(val));
          }}
        />
        <M3Checkbox checked={showGloss} label="Show gloss text" onChange={setShowGloss} />
      </div>
    </section>
  );
}
