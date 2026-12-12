import { useId, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Check, Pencil } from 'lucide-react';
import type { SessionSummary, TranscriptLine } from '@saha/shared';
import { formatDateTime, formatOffset } from '@saha/ui/format';
import { useToasts } from '@saha/ui/toast';
import { api, errorMessage } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { PageHeader } from '../components/PageHeader';
import { Empty, ErrorState, Loading } from '../components/Status';

function Line({ sessionId, line }: { sessionId: number; line: TranscriptLine }) {
  const id = useId();
  const toast = useToasts((s) => s.show);
  const [current, setCurrent] = useState(line);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(line.text);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!draft.trim()) {
      setError('A line cannot be empty.');
      return;
    }
    try {
      setCurrent(await api.correctLine(sessionId, current.seq, draft.trim()));
      setEditing(false);
      setError(null);
      toast('Line corrected. Students and the tutor see the new text.');
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };

  return (
    <li className="transcript-line">
      <time dateTime={`PT${Math.floor(current.offset_ms / 1000)}S`}>
        {formatOffset(current.offset_ms)}
      </time>
      {editing ? (
        <div className="transcript-line__edit">
          <label htmlFor={`${id}-text`} className="visually-hidden">
            Line at {formatOffset(current.offset_ms)}
          </label>
          <input
            id={`${id}-text`}
            type="text"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
            }}
          />
          <div className="button-row">
            <button type="button" className="button button--compact" onClick={() => void save()}>
              Save
            </button>
            <button
              type="button"
              className="button button--secondary button--compact"
              onClick={() => {
                setEditing(false);
                setDraft(current.text);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
          {error && <p className="field__error">{error}</p>}
        </div>
      ) : (
        <div className="transcript-line__view">
          <span>{current.text}</span>
          {current.corrected && (
            <span className="badge badge--live">
              <Check size={14} aria-hidden="true" /> Corrected
            </span>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label={`Correct the line at ${formatOffset(current.offset_ms)}`}
            onClick={() => {
              setEditing(true);
            }}
          >
            <Pencil size={18} aria-hidden="true" />
          </button>
        </div>
      )}
    </li>
  );
}

function Transcript({ session }: { session: SessionSummary }) {
  const { state, reload } = useAsync(
    (signal) => api.chapter(session.chapter_id, signal),
    `transcript-${session.id}`,
  );
  if (state.status === 'loading') return <Loading label="Loading the transcript…" />;
  if (state.status === 'error') {
    return (
      <ErrorState title="Could not load the transcript." error={state.error} onRetry={reload} />
    );
  }
  const lines = state.data.transcripts.find((t) => t.session.id === session.id)?.lines ?? [];
  if (lines.length === 0) return <Empty title="This class has no transcript lines." />;
  return (
    <ol className="transcript transcript--edit">
      {lines.map((line) => (
        <Line key={line.seq} sessionId={session.id} line={line} />
      ))}
    </ol>
  );
}

/** Review a class transcript and correct what speech recognition got wrong. */
export function Transcripts() {
  const id = useId();
  const [params, setParams] = useSearchParams();
  const { state, reload } = useAsync((signal) => api.sessions('ended', signal), 'ended-classes');
  const chosen = Number(params.get('session'));

  return (
    <>
      <PageHeader title="Transcripts" eyebrow="Teacher">
        <p className="lede">Correct any line; students and the tutor see the corrected text.</p>
      </PageHeader>
      {state.status === 'loading' && <Loading label="Loading classes…" />}
      {state.status === 'error' && (
        <ErrorState title="Could not load classes." error={state.error} onRetry={reload} />
      )}
      {state.status === 'success' &&
        (state.data.length === 0 ? (
          <Empty title="No finished classes yet.">
            <p>Transcripts appear here when a class ends.</p>
          </Empty>
        ) : (
          <>
            <div className="field">
              <label htmlFor={`${id}-class`}>Class</label>
              <select
                id={`${id}-class`}
                value={chosen || ''}
                onChange={(e) => {
                  setParams(e.target.value ? { session: e.target.value } : {});
                }}
              >
                <option value="">Choose a class</option>
                {state.data.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.chapter_title}, {formatDateTime(s.started_at)}
                  </option>
                ))}
              </select>
            </div>
            {state.data
              .filter((s) => s.id === chosen)
              .map((s) => (
                <Transcript key={s.id} session={s} />
              ))}
          </>
        ))}
    </>
  );
}
