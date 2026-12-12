import { useEffect, useId, useMemo, useRef, useState, type Ref } from 'react';
import type { ChapterDetail, Diagram } from '@saha/shared';
import { useReadAloud } from '../../lib/speech/useReadAloud';
import { useSettings } from '../../stores/settings';
import { ChapterText } from './ChapterText';
import { chapterSections, chunkAnchor } from './chapterSections';
import { TranscriptList } from './TranscriptList';
import { reducedMotion } from '../../lib/motion';

interface PlayerButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

function PlayerButton({
  label,
  onPress,
  disabled = false,
  primary = false,
  ref,
}: PlayerButtonProps) {
  return (
    <button
      ref={ref}
      type="button"
      className={primary ? 'button button--compact' : 'button button--secondary button--compact'}
      aria-disabled={disabled}
      onClick={() => {
        if (!disabled) onPress();
      }}
    >
      {label}
    </button>
  );
}

function Player({
  chapter,
  diagrams,
  focusOnMount,
}: {
  chapter: ChapterDetail;
  diagrams: readonly Diagram[];
  focusOnMount: boolean;
}) {
  const toggleRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusOnMount) toggleRef.current?.focus();
  }, [focusOnMount]);
  const chunks = useMemo(
    () => chapterSections(chapter.chunks).flatMap((s) => s.chunks),
    [chapter.chunks],
  );
  const texts = useMemo(() => chunks.map((c) => c.text), [chunks]);
  const { state, supported, dispatch } = useReadAloud(texts);
  const reading = state.status !== 'idle' && state.index !== null ? chunks[state.index] : undefined;
  const readingId = reading?.id ?? null;

  useEffect(() => {
    if (readingId === null) return;
    const reduce = reducedMotion();
    document
      .getElementById(chunkAnchor({ id: readingId }))
      ?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [readingId]);

  if (!supported) {
    return (
      <p className="status">This browser cannot read text aloud. A screen reader still can.</p>
    );
  }
  if (chunks.length === 0) return null;

  const position = (state.index ?? 0) + 1;
  const atStart = state.index === null || state.index === 0;
  const atEnd = state.index !== null && state.index >= chunks.length - 1;
  const toggle =
    state.status === 'playing'
      ? { label: 'Pause', action: { type: 'pause' } as const }
      : state.status === 'paused'
        ? { label: 'Resume', action: { type: 'resume' } as const }
        : { label: 'Play', action: { type: 'play' } as const };

  return (
    <>
      {/* aria-disabled keeps buttons focusable, so keyboard focus is never dropped mid-lesson. */}
      <div className="player" role="group" aria-label="Read aloud">
        <PlayerButton
          label="Previous"
          disabled={atStart}
          onPress={() => {
            dispatch({ type: 'previous' });
          }}
        />
        <PlayerButton
          ref={toggleRef}
          label={toggle.label}
          primary
          onPress={() => {
            dispatch(toggle.action);
          }}
        />
        <PlayerButton
          label="Next"
          disabled={atEnd}
          onPress={() => {
            dispatch({ type: 'next' });
          }}
        />
        <PlayerButton
          label="Stop"
          disabled={state.status === 'idle'}
          onPress={() => {
            dispatch({ type: 'stop' });
            toggleRef.current?.focus();
          }}
        />
        <p className="player__status">
          {state.status === 'idle'
            ? `${chunks.length} sections`
            : `Section ${position} of ${chunks.length}`}
        </p>
      </div>
      {state.error && (
        <p className="field__error" role="alert">
          {state.error}
        </p>
      )}
      <ChapterText
        chunks={chapter.chunks}
        readingId={readingId}
        diagrams={diagrams}
        chapterId={chapter.id}
      />
    </>
  );
}

/** For screen-reader and read-aloud users: chapter text first, in reading order. */
export function ListenView({
  chapter,
  diagrams = [],
  readAloudOn = false,
}: {
  chapter: ChapterDetail;
  diagrams?: readonly Diagram[];
  readAloudOn?: boolean;
}) {
  const id = useId();
  // On when the learner turned it on, or ALO did for the Non-visual pathway.
  const readAloud = useSettings((s) => s.readAloud) || readAloudOn;
  const update = useSettings((s) => s.update);
  // Turning read aloud on replaces the button that was pressed; focus moves to Play instead.
  const [justEnabled, setJustEnabled] = useState(false);
  return (
    <>
      {readAloud ? (
        <Player chapter={chapter} diagrams={diagrams} focusOnMount={justEnabled} />
      ) : (
        <>
          <div className="status">
            <p>
              Read aloud is off. Screen readers can read this page as usual, or SAHA can read the
              chapter to you.
            </p>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                update({ readAloud: true });
                setJustEnabled(true);
              }}
            >
              Turn on read aloud
            </button>
          </div>
          <ChapterText chunks={chapter.chunks} diagrams={diagrams} chapterId={chapter.id} />
        </>
      )}
      <section className="section" aria-labelledby={`${id}-transcripts`}>
        <h2 id={`${id}-transcripts`}>Class transcripts</h2>
        <TranscriptList transcripts={chapter.transcripts} />
      </section>
    </>
  );
}
