import type { Citation } from '@saha/shared';
import { motion } from 'motion/react';
import { SPRING } from '../../lib/motion';
import { useCitation } from '../../stores/citation';
import { longLabel, shortLabel } from './citationLabel';

/** Opens the split source view at the exact passage span. */
export function CitationChip({ citation }: { citation: Citation }) {
  const show = useCitation((s) => s.show);
  const open = useCitation((s) => s.open);
  const active =
    open?.chunkId === citation.chunkId &&
    open.start === citation.start &&
    open.end === citation.end;
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 1.12 }}
      transition={SPRING}
      className="chip"
      aria-pressed={active}
      aria-label={`Show source, ${shortLabel(citation)}`}
      title={`Show the source on ${longLabel(citation)}`}
      onClick={(event) => {
        show(citation, event.currentTarget);
      }}
    >
      {shortLabel(citation)}
    </motion.button>
  );
}
