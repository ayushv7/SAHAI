import { useEffect, useId, useRef, useState } from 'react';
import type { Chunk, Diagram } from '@saha/shared';
import { KeyTerms } from '../KeyTerms';
import { InlineLessonDiagram } from '../diagram/InlineLessonDiagram';
import { workingDiagrams } from '../diagram/diagramQuality';
import { chapterSections, chunkAnchor } from './chapterSections';

interface StepsViewProps {
  chunks: Chunk[];
  checkpoints: boolean;
  terms: readonly string[] | null;
  /** Moves focus to the tutor's question box. */
  onAskTutor: () => void;
  diagrams?: readonly Diagram[];
  chapterId?: number;
}

/** Focus pathway: one section of the chapter at a time, with a checkpoint before moving on. */
export function StepsView({
  chunks,
  checkpoints,
  terms,
  onAskTutor,
  diagrams = [],
  chapterId,
}: StepsViewProps) {
  const id = useId();
  const sections = chapterSections(chunks);
  const [step, setStep] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const section = sections[step];

  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = true;
  }, [step]);

  if (!section) return <p>No text could be read from this chapter.</p>;
  const last = step === sections.length - 1;
  const cleanDiagrams = workingDiagrams(diagrams);
  const stepPages = new Set(
    section.chunks.map((c) => c.page).filter((p): p is number => typeof p === 'number' && p > 0),
  );
  const matchedDiagrams = cleanDiagrams.filter((d) => stepPages.has(d.page));
  const sectionDiagrams =
    matchedDiagrams.length > 0 ? matchedDiagrams : step === 0 ? cleanDiagrams : [];

  return (
    <section className="section steps" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Step by step</h2>
      <p className="quiz__progress">
        Step {step + 1} of {sections.length}
      </p>
      <div className="quiz__bar" aria-hidden="true">
        <span style={{ width: `${((step + 1) / sections.length) * 100}%` }} />
      </div>
      <h3 tabIndex={-1} ref={heading}>
        {section.label}
      </h3>
      {section.chunks.map((chunk) => (
        <p key={chunk.id} id={chunkAnchor(chunk)} className="chunk">
          <KeyTerms text={chunk.text} terms={terms} />
        </p>
      ))}
      {sectionDiagrams.map((d) => (
        <InlineLessonDiagram
          key={d.id}
          diagram={d}
          {...(chapterId !== undefined ? { chapterId } : {})}
        />
      ))}
      {checkpoints && !last && (
        <div className="status checkpoint">
          <p className="status__title">Checkpoint</p>
          <p>Did that step make sense? Move on when you are ready, or ask about it first.</p>
          <button type="button" className="link-button" onClick={onAskTutor}>
            Ask the tutor about this step
          </button>
        </div>
      )}
      <div className="button-row">
        <button
          type="button"
          className="button button--secondary"
          aria-disabled={step === 0}
          onClick={() => {
            if (step > 0) setStep(step - 1);
          }}
        >
          Previous step
        </button>
        <button
          type="button"
          className="button"
          aria-disabled={last}
          onClick={() => {
            if (!last) setStep(step + 1);
          }}
        >
          {last ? 'Last step' : 'Next step'}
        </button>
      </div>
    </section>
  );
}
