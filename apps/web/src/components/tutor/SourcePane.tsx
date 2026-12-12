import { useEffect, useId, useRef } from 'react';
import { motion } from 'motion/react';
import { DURATION, SPRING } from '../../lib/motion';
import type { ChapterDetail, Citation } from '@saha/shared';
import { useCitation } from '../../stores/citation';
import { ChapterText, CITED_SPAN_ID } from '../lesson/ChapterText';
import { longLabel } from './citationLabel';
import { reducedMotion } from '../../lib/motion';

/** Left half of the split view: the chapter, scrolled to and highlighting the cited sentence. */
export function SourcePane({ chapter, citation }: { chapter: ChapterDetail; citation: Citation }) {
  const id = useId();
  const close = useCitation((s) => s.close);
  const pane = useRef<HTMLElement>(null);
  const transcriptCited = citation.source === 'transcript';

  // Escape returns to the answer, unless a dialog (e.g. Settings) is handling it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      close();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [close]);

  useEffect(() => {
    const span = document.getElementById(CITED_SPAN_ID);
    if (!span) {
      pane.current?.focus();
      return;
    }
    const reduce = reducedMotion();
    span.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    span.focus({ preventScroll: true });
  }, [citation]);

  return (
    <motion.section
      ref={pane}
      className="source-pane"
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ x: SPRING, opacity: { duration: DURATION.sm / 1000 } }}
    >
      <div className="source-pane__header">
        <h2 id={`${id}-title`}>Source: {longLabel(citation)}</h2>
        <button
          type="button"
          className="button button--secondary button--compact"
          onClick={() => {
            close();
          }}
        >
          Close source
        </button>
      </div>
      <p className="field__hint">
        The highlighted sentence supports the tutor’s answer. Press Escape to go back to it.
      </p>
      {transcriptCited ? (
        <p>This source is a class transcript; open it from the lesson view.</p>
      ) : (
        <ChapterText chunks={chapter.chunks} cited={citation} />
      )}
    </motion.section>
  );
}
