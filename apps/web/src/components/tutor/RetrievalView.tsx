import type { RetrievalTrace } from '@saha/shared';
import { motion } from 'motion/react';
import { DURATION, EASE_OUT } from '../../lib/motion';
import { CitationChip } from './CitationChip';
import { longLabel } from './citationLabel';

function summary(trace: RetrievalTrace, answered: boolean): string {
  const searched = `Searched ${trace.searched} passages`;
  if (trace.used.length === 0) return `${searched} → no matches`;
  return answered
    ? `${searched} → ${trace.used.length} used`
    : `${searched} → ${trace.used.length} related, none answer it`;
}

/** Shows what retrieval found: how many passages were searched and how relevant the best were. */
export function RetrievalView({ trace, answered }: { trace: RetrievalTrace; answered: boolean }) {
  return (
    <div className="retrieval">
      <p className="retrieval__summary">{summary(trace, answered)}</p>
      {trace.used.length > 0 && (
        <ol className="retrieval__list">
          {trace.used.map((p) => {
            const percent = Math.round(p.relevance * 100);
            return (
              <li key={p.chunkId}>
                <span className="retrieval__label">{longLabel(p)}</span>
                <span className="bar" aria-hidden="true">
                  <motion.span
                    className="bar__fill"
                    initial={{ width: 0 }}
                    animate={{ width: `${percent}%` }}
                    transition={{ duration: DURATION.lg / 1000, ease: EASE_OUT }}
                  />
                </span>
                <span className="retrieval__score">
                  {percent}%<span className="visually-hidden"> relevance</span>
                </span>
                {p.cited && <span className="badge badge--live">Cited</span>}
                {!answered && (
                  <CitationChip
                    citation={{
                      chunkId: p.chunkId,
                      source: p.source,
                      page: p.page,
                      start: 0,
                      end: p.text.length,
                    }}
                  />
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
