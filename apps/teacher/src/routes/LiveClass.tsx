import { useId, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { Maximize2, Share2, Square } from 'lucide-react';
import type { SessionSummary } from '@saha/shared';
import { useToasts } from '@saha/ui/toast';
import { api, errorMessage } from '../lib/api';
import { classCode, joinUrl } from '../lib/joinUrl';
import { speechOriginOf } from '@saha/ui/SpeechBadge';
import { useAsync } from '../lib/useAsync';
import { useMonitor } from '../lib/useMonitor';
import { DeviceList } from '../components/DeviceList';
import { PageHeader } from '../components/PageHeader';
import { QrCode } from '../components/QrCode';
import { SpeechCapture } from '../components/SpeechCapture';
import { Empty, ErrorState, Loading } from '../components/Status';

function CaptionMonitor({ lines }: { lines: { seq: number; text: string }[] }) {
  return (
    <section className="monitor" aria-labelledby="monitor-title">
      <h2 id="monitor-title">Caption monitor</h2>
      <p className="field__hint">What students see, line by line, as it is saved.</p>
      <ol className="monitor__lines">
        <AnimatePresence initial={false}>
          {lines.slice(-6).map((line) => (
            <motion.li
              key={line.seq}
              layout="position"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
            >
              {line.text}
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
      {lines.length === 0 && <p>Waiting for the first line…</p>}
    </section>
  );
}

function ShareFile({ chapterId }: { chapterId: number }) {
  const id = useId();
  const toast = useToasts((s) => s.show);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="share-file">
      <label htmlFor={`${id}-file`} className="button button--secondary">
        <Share2 size={18} aria-hidden="true" /> Share a file
      </label>
      <input
        id={`${id}-file`}
        type="file"
        className="visually-hidden"
        accept=".pdf,.txt,.md,.png,.jpg,.jpeg"
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setBusy(true);
          setError(null);
          api.shareFile(chapterId, file).then(
            (shared) => {
              toast(`Shared “${shared.filename}” with the class.`);
              setBusy(false);
            },
            (failure: unknown) => {
              setError(errorMessage(failure));
              setBusy(false);
            },
          );
        }}
      />
      {error && <p className="field__error">{error}</p>}
    </div>
  );
}

function Classroom({ session }: { session: SessionSummary }) {
  const stage = useRef<HTMLDivElement>(null);
  const monitor = useMonitor(session.id);
  const health = useAsync((signal) => api.health(signal), 'teacher-health');
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState<string | null>(null);
  const ended = monitor.connection === 'ended';
  const url =
    health.state.status === 'success'
      ? joinUrl(session.id, health.state.data.lan_host, health.state.data.student_port)
      : null;
  const speechOrigin = speechOriginOf(
    health.state.status === 'success' ? health.state.data.speech : undefined,
  );

  return (
    <>
      <PageHeader title={session.chapter_title} eyebrow={`Live class · ${session.subject}`} />
      <div className="classroom" ref={stage}>
        <div className="classroom__main">
          <CaptionMonitor lines={monitor.lines} />
          <SpeechCapture sessionId={session.id} ended={ended} origin={speechOrigin} />
          {ended ? (
            <div className="status status--success" role="status">
              <p className="status__title">Class ended.</p>
              <p>
                {monitor.lines.length} lines were saved to the chapter.{' '}
                <Link to={`/transcripts?session=${session.id}`}>Review the transcript</Link>
              </p>
              {monitor.lines.length > 0 && <ClassNotesButton sessionId={session.id} />}
            </div>
          ) : (
            <div className="button-row">
              <ShareFile chapterId={session.chapter_id} />
              <button
                type="button"
                className="button button--secondary"
                onClick={() => {
                  void stage.current?.requestFullscreen();
                }}
              >
                <Maximize2 size={18} aria-hidden="true" /> Present full screen
              </button>
              <button
                type="button"
                className="button button--warning"
                aria-disabled={ending}
                onClick={() => {
                  if (ending) return;
                  setEnding(true);
                  api.endClass(session.id).then(
                    () => {
                      setEnding(false);
                    },
                    (failure: unknown) => {
                      setEndError(errorMessage(failure));
                      setEnding(false);
                    },
                  );
                }}
              >
                <Square size={18} aria-hidden="true" /> {ending ? 'Ending…' : 'End class'}
              </button>
            </div>
          )}
          {endError && <p className="field__error">{endError}</p>}
        </div>
        {!ended && (
          <aside className="classroom__side" aria-label="Joining">
            <section className="join" aria-labelledby="join-title">
              <h2 id="join-title">Join on your phone</h2>
              {url ? (
                <>
                  <QrCode text={url} label={`QR code that opens ${url}`} />
                  <p className="join__code">
                    Class code <strong>{classCode(session.id)}</strong>
                  </p>
                  <p className="join__url">
                    <code>{url}</code>
                  </p>
                </>
              ) : (
                <Loading label="Finding the school network address…" />
              )}
              <p className="field__hint">
                Students scan with the phone camera on the school Wi-Fi, or open SAHA and enter the
                class code. No app or account needed.
              </p>
            </section>
            <DeviceList devices={monitor.devices} />
          </aside>
        )}
      </div>
    </>
  );
}

/** A live class by id, or (at /class) the class that is live now. */
export function LiveClass() {
  const { sessionId } = useParams();
  const id = sessionId ? Number(sessionId) : null;
  const { state, reload } = useAsync(
    async (signal) => (id ? [await api.session(id, signal)] : api.sessions('live', signal)),
    `class-${String(id)}`,
  );
  if (state.status === 'loading') return <Loading label="Loading the class…" />;
  if (state.status === 'error') {
    return <ErrorState title="Could not load the class." error={state.error} onRetry={reload} />;
  }
  const session = state.data[0];
  if (!session) {
    return (
      <>
        <PageHeader title="Live class" eyebrow="Teacher" />
        <Empty title="No class is live.">
          <p>
            Start one from the <Link to="/">dashboard</Link>.
          </p>
        </Empty>
      </>
    );
  }
  if (!id) return <Navigate replace to={`/class/${session.id}`} />;
  return <Classroom session={session} />;
}

/** AI notes from the class transcript, shown to students on the chapter page. */
function ClassNotesButton({ sessionId }: { sessionId: number }) {
  const [state, setState] = useState<'idle' | 'working' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [cloud, setCloud] = useState(false);
  const cloudStatus = useAsync((signal) => api.cloud(signal), 'cloud-notes');
  const cloudOn = cloudStatus.state.status === 'success' && cloudStatus.state.data.enabled.notes;
  if (state === 'done')
    return <p>Notes are ready. Students see them on the chapter page, labelled as AI notes.</p>;
  return (
    <>
      <button
        type="button"
        className="button button--secondary"
        disabled={state === 'working'}
        onClick={() => {
          setState('working');
          setError(null);
          api.classNotes(sessionId, cloudOn && cloud).then(
            () => {
              setState('done');
            },
            (cause: unknown) => {
              setState('idle');
              setError(errorMessage(cause));
            },
          );
        }}
      >
        {state === 'working'
          ? 'Making notes…'
          : cloudOn && cloud
            ? 'Make class notes with Groq (cloud)'
            : 'Make class notes with the local AI'}
      </button>
      {cloudOn && (
        <label className="choice">
          <input
            type="checkbox"
            checked={cloud}
            onChange={(e) => {
              setCloud(e.target.checked);
            }}
          />{' '}
          Use Groq (Cloud · online): the transcript is sent to Groq
        </label>
      )}
      {error && <p className="field__error">{error}</p>}
    </>
  );
}
