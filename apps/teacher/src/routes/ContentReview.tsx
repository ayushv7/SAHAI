import { useId, useState } from 'react';
import type { Chunk } from '@saha/shared';
import { api, errorMessage } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { PageHeader } from '../components/PageHeader';
import { Empty, ErrorState, Loading } from '../components/Status';

/** Low-confidence OCR text and translations that lost a number: confirm or correct each. */
export function ContentReview() {
  const id = useId();
  const chapters = useAsync((signal) => api.chapters(signal), 'review-chapters');
  const [chapterId, setChapterId] = useState<number | null>(null);
  return (
    <>
      <PageHeader title="Content review" eyebrow="Review">
        <p className="lede">
          Text read by OCR with low confidence, and translations where a number, unit or formula
          changed. Corrections reach students and the tutor straight away.
        </p>
      </PageHeader>
      {chapters.state.status === 'loading' && <Loading label="Loading chapters…" />}
      {chapters.state.status === 'error' && (
        <ErrorState
          title="Could not load chapters."
          error={chapters.state.error}
          onRetry={chapters.reload}
        />
      )}
      {chapters.state.status === 'success' && (
        <div className="field">
          <label htmlFor={`${id}-ch`}>Chapter</label>
          <select
            id={`${id}-ch`}
            value={chapterId ?? ''}
            onChange={(e) => {
              setChapterId(e.target.value ? Number(e.target.value) : null);
            }}
          >
            <option value="">Choose a chapter…</option>
            {chapters.state.data.map((c) => (
              <option key={c.id} value={c.id}>
                {c.subject}: {c.title}
              </option>
            ))}
          </select>
        </div>
      )}
      {chapterId !== null && <ReviewList chapterId={chapterId} />}
    </>
  );
}

function ReviewList({ chapterId }: { chapterId: number }) {
  const { state, reload } = useAsync(
    (signal) => api.reviewChunks(chapterId, signal),
    `review-${chapterId}`,
  );
  if (state.status === 'loading') return <Loading label="Loading text to check…" />;
  if (state.status === 'error')
    return (
      <ErrorState title="Could not load text to check." error={state.error} onRetry={reload} />
    );
  if (state.data.length === 0) return <Empty title="Nothing to check in this chapter." />;
  return (
    <ul className="record-list">
      {state.data.map((chunk) => (
        <ReviewItem key={chunk.id} chapterId={chapterId} chunk={chunk} onSaved={reload} />
      ))}
    </ul>
  );
}

function ReviewItem({
  chapterId,
  chunk,
  onSaved,
}: {
  chapterId: number;
  chunk: Chunk;
  onSaved: () => void;
}) {
  const id = useId();
  const [text, setText] = useState(chunk.text);
  const [error, setError] = useState<string | null>(null);
  return (
    <li>
      <div className="field">
        <label htmlFor={`${id}-t`}>
          Page {chunk.page ?? '–'}
          {chunk.needs_review
            ? ' · translation changed a number or formula'
            : ' · low-confidence OCR'}
        </label>
        {chunk.original && <p className="field__hint">Original: {chunk.original}</p>}
        <textarea
          id={`${id}-t`}
          rows={4}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
          }}
        />
        {error && <p className="field__error">{error}</p>}
      </div>
      <button
        type="button"
        className="button"
        onClick={() => {
          api.correctChunk(chapterId, chunk.id, text).then(onSaved, (cause: unknown) => {
            setError(errorMessage(cause));
          });
        }}
      >
        Confirm<span className="visually-hidden"> page {chunk.page ?? ''} text</span>
      </button>
    </li>
  );
}
