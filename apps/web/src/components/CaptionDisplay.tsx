import { useState, type CSSProperties } from 'react';
import type { CaptionState, ConnectionStatus } from '../lib/captions';
import { chunkLine } from '../lib/keyTerms';
import { AnimatePresence, motion } from 'motion/react';
import { DURATION, SPRING } from '../lib/motion';
import { KeyTerms } from './KeyTerms';

const CONNECTION_LABEL: Record<ConnectionStatus, string> = {
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Connection lost. Reconnecting…',
  ended: 'Session ended',
};

/** How captions are shown, set by ALO from the learner's pathways. */
export interface CaptionConfig {
  /** Large, high-contrast captions with zoom buttons (Low vision). */
  large: boolean;
  zoom: boolean;
  /** Captions fill the view (Deaf & hard of hearing). */
  primary: boolean;
  /** Visual alert when the latest line is a question (Deaf & hard of hearing). */
  questionAlert: boolean;
  /** Short chunks instead of whole lines (Reading). */
  chunked: boolean;
  /** Key terms to mark (Reading); null for none. */
  keyTerms: readonly string[] | null;
  /** Only the current line, with a "Now" marker (Focus & sensory). */
  oneLine: boolean;
}

export const plainCaptions: CaptionConfig = {
  large: false,
  zoom: false,
  primary: false,
  questionAlert: false,
  chunked: false,
  keyTerms: null,
  oneLine: false,
};

const ZOOM_STEPS = [1, 1.25, 1.5, 2, 2.5];

interface CaptionDisplayProps {
  captions: CaptionState;
  /** Send each finished line to screen readers through a polite live region. */
  announce: boolean;
  historySize?: number;
  config?: CaptionConfig;
}

export function CaptionDisplay({
  captions,
  announce,
  historySize = 3,
  config = plainCaptions,
}: CaptionDisplayProps) {
  const { connection, lines, partial } = captions;
  const [zoom, setZoom] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const latest = lines.at(-1);
  const terms = config.keyTerms;
  let history = lines
    .slice(partial ? -historySize : -historySize - 1, partial ? undefined : -1)
    .map((l) => ({ key: String(l.seq), text: l.text }));
  let current = partial || latest?.text || '';
  if (config.chunked && current) {
    // Show the newest short chunk large, and the earlier chunks of the line as history.
    const chunks = chunkLine(current);
    current = chunks.at(-1) ?? current;
    history = [
      ...history.flatMap((h) =>
        chunkLine(h.text).map((c, i) => ({ key: `${h.key}-${i}`, text: c })),
      ),
      ...chunks.slice(0, -1).map((c, i) => ({ key: `now-${i}`, text: c })),
    ].slice(-historySize * 2);
  }
  // The latest question stays up until dismissed or a newer one is asked, so a student who
  // looked away (to the board, or an interpreter) still sees it.
  const lastQuestion = config.questionAlert
    ? lines.findLast((l) => l.text.trim().endsWith('?'))
    : undefined;
  const question = lastQuestion && lastQuestion.seq !== dismissed ? lastQuestion : undefined;
  const classes = [
    'captions',
    config.large ? 'captions--large' : '',
    config.primary ? 'captions--primary' : '',
    config.oneLine ? 'captions--one-line' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const empty = connection === 'ended' ? 'No more captions.' : 'Waiting for the teacher…';

  return (
    <section aria-label="Live captions">
      <div className="captions__bar">
        <span className={connection === 'live' ? 'badge badge--live' : 'badge badge--muted'}>
          {connection === 'live' && <span className="live-dot" aria-hidden="true" />}
          {CONNECTION_LABEL[connection]}
        </span>
        {config.zoom && (
          <span className="button-row" role="group" aria-label="Caption size">
            <button
              type="button"
              className="button button--secondary button--compact"
              aria-disabled={zoom === 0}
              onClick={() => {
                setZoom((z) => Math.max(0, z - 1));
              }}
            >
              Smaller
            </button>
            <button
              type="button"
              className="button button--secondary button--compact"
              aria-disabled={zoom === ZOOM_STEPS.length - 1}
              onClick={() => {
                setZoom((z) => Math.min(ZOOM_STEPS.length - 1, z + 1));
              }}
            >
              Larger
            </button>
          </span>
        )}
      </div>
      <AnimatePresence>
        {question && (
          <motion.div
            key={question.seq}
            className="question-alert"
            role="status"
            initial={{ opacity: 0, y: -12 }}
            animate={{
              opacity: 1,
              y: 0,
              transition: { y: SPRING, opacity: { duration: DURATION.sm / 1000 } },
            }}
            exit={{ opacity: 0, transition: { duration: DURATION.sm / 1000 } }}
          >
            <p>
              <strong>Question asked:</strong> {question.text}
            </p>
            <button
              type="button"
              className="button button--secondary button--compact"
              onClick={() => {
                setDismissed(question.seq);
              }}
            >
              Got it
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      <div className={classes} style={{ '--caption-zoom': ZOOM_STEPS[zoom] } as CSSProperties}>
        {!config.oneLine && (
          <ol className="captions__history" aria-hidden="true">
            {history.map((line) => (
              <motion.li
                key={line.key}
                layout="position"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: DURATION.md / 1000 }}
              >
                <KeyTerms text={line.text} terms={terms} />
              </motion.li>
            ))}
          </ol>
        )}
        {/* Visual only: partial words would flood a screen reader, so finished lines are announced below. */}
        <motion.p
          key={latest?.seq ?? 0}
          className={`captions__current${partial ? ' captions__current--partial' : ''}`}
          aria-hidden="true"
          initial={{ opacity: 0.4, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: DURATION.sm / 1000 }}
        >
          {config.oneLine && <span className="captions__now">Now: </span>}
          {current ? <KeyTerms text={current} terms={terms} /> : empty}
        </motion.p>
      </div>
      {announce && (
        <div className="visually-hidden" aria-live="polite" aria-atomic="true">
          {latest?.text}
        </div>
      )}
    </section>
  );
}
