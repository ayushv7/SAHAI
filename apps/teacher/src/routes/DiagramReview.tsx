import { useId, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2 } from 'lucide-react';
import type { ReviewItem } from '@saha/shared';
import { useToasts } from '@saha/ui/toast';
import { api, errorMessage } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { PageHeader } from '../components/PageHeader';
import { Empty, ErrorState, Loading } from '../components/Status';

function ReviewCard({ item, onDone }: { item: ReviewItem; onDone: () => void }) {
  const id = useId();
  const toast = useToasts((s) => s.show);
  const isEdge = item.item_kind === 'edge';
  const [label, setLabel] = useState(item.label);
  const [short, setShort] = useState(item.label_short);
  const [connectionType, setConnectionType] = useState(item.connection_type ?? item.label_short);
  const [error, setError] = useState<string | null>(null);
  const changed = isEdge
    ? connectionType.trim() !== (item.connection_type ?? item.label_short)
    : label.trim() !== item.label || short.trim() !== item.label_short;

  const verify = async () => {
    if (!isEdge && !label.trim()) {
      setError('The label cannot be empty.');
      return;
    }
    try {
      if (isEdge) {
        await api.verifyEdge(item, connectionType.trim() || null);
        toast(`Verified connection “${item.label}”.`);
      } else {
        await api.verifyLabel(item, label.trim(), short.trim());
        toast(
          changed ? `Corrected and verified “${label.trim()}”.` : `Verified “${label.trim()}”.`,
        );
      }
      onDone();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };

  return (
    <motion.li
      className="review-card"
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: 24 }}
    >
      <p className="eyebrow">
        {item.chapter_title} · {item.diagram_title} · page {item.page}
        {typeof item.confidence === 'number' &&
          ` · ${Math.round(item.confidence * 100)}% confidence`}
      </p>
      <p className="review-card__detail">
        {item.detail}
        {item.reason && ` (${item.reason})`}
        {item.ocr_text && ` OCR read: “${item.ocr_text}”.`}
      </p>
      {isEdge ? (
        <>
          <p className="field__hint">{item.label}</p>
          <div className="field">
            <label htmlFor={`${id}-conn`}>Connection type (e.g. series, parallel across R1)</label>
            <input
              id={`${id}-conn`}
              type="text"
              value={connectionType}
              onChange={(e) => {
                setConnectionType(e.target.value);
              }}
            />
          </div>
        </>
      ) : (
        <>
          <div className="field">
            <label htmlFor={`${id}-label`}>Label (spoken and listed)</label>
            <input
              id={`${id}-label`}
              type="text"
              value={label}
              onChange={(e) => {
                setLabel(e.target.value);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-short`}>Short label (drawn on the diagram)</label>
            <input
              id={`${id}-short`}
              type="text"
              value={short}
              onChange={(e) => {
                setShort(e.target.value);
              }}
            />
          </div>
        </>
      )}
      {error && <p className="field__error">{error}</p>}
      <button type="button" className="button" onClick={() => void verify()}>
        <CheckCircle2 size={18} aria-hidden="true" />
        {changed ? 'Save correction and verify' : 'Confirm as written'}
      </button>
    </motion.li>
  );
}

/** Labels read from diagrams that nobody has checked; students hear a warning until you do. */
export function DiagramReview() {
  const { state, reload } = useAsync((signal) => api.reviewQueue(signal), 'review');
  const [done, setDone] = useState<string[]>([]);
  const key = (i: ReviewItem) =>
    `${i.chapter_id}/${i.diagram_id}/${i.item_kind ?? 'node'}/${i.edge_id ?? i.node_id}`;
  const queue = state.status === 'success' ? state.data.filter((i) => !done.includes(key(i))) : [];

  return (
    <>
      <PageHeader title="Diagram review" eyebrow="Teacher">
        <p className="lede">
          DiagramVoice warns students about unchecked labels. Confirm each one, or correct it, and
          it counts as teacher-verified.
        </p>
      </PageHeader>
      {state.status === 'loading' && <Loading label="Loading the review queue…" />}
      {state.status === 'error' && (
        <ErrorState title="Could not load the review queue." error={state.error} onRetry={reload} />
      )}
      {state.status === 'success' &&
        (queue.length === 0 ? (
          <Empty title="Every diagram label is checked." icon={CheckCircle2} />
        ) : (
          <>
            <p role="status">
              {queue.length} label{queue.length === 1 ? '' : 's'} to check.
            </p>
            <ul className="review-queue">
              <AnimatePresence initial={false}>
                {queue.map((item) => (
                  <ReviewCard
                    key={key(item)}
                    item={item}
                    onDone={() => {
                      setDone((d) => [...d, key(item)]);
                    }}
                  />
                ))}
              </AnimatePresence>
            </ul>
          </>
        ))}
    </>
  );
}
