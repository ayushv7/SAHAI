import { useId, useState, type SubmitEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { ArrowRight, Radio } from 'lucide-react';
import { CountUp } from '@saha/ui/CountUp';
import { formatDateTime } from '@saha/ui/format';
import { useMagnetic, usePointerEffects, useTilt } from '@saha/ui/pointer';
import type { Overview, QuizQuestion } from '@saha/shared';
import { api, errorMessage } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { useMotionLevel } from '../lib/useMotionLevel';
import { PageHeader } from '../components/PageHeader';
import { Empty, ErrorState, Loading } from '../components/Status';
import { useToasts } from '@saha/ui/toast';

function StartClass({ overview }: { overview: Overview }) {
  const id = useId();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const chapterId = Number(new FormData(event.currentTarget).get('chapter'));
    try {
      const session = await api.startClass(chapterId);
      await navigate(`/class/${session.id}`);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };
  if (overview.recent.length === 0) return null;
  return (
    <form className="start-class" onSubmit={(e) => void onSubmit(e)}>
      <div className="field">
        <label htmlFor={`${id}-chapter`}>Chapter</label>
        <select id={`${id}-chapter`} name="chapter">
          {overview.recent.map((c) => (
            <option key={c.id} value={c.id}>
              {c.subject}: {c.title}
            </option>
          ))}
        </select>
      </div>
      <button type="submit" className="button">
        Start a class
      </button>
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** Live class, recent uploads and how the class is doing, at a glance. */
export function Dashboard() {
  const id = useId();
  const level = useMotionLevel();
  const pointer = usePointerEffects(level);
  const tilt = useTilt(pointer);
  const pull = useMagnetic(pointer);
  const { state, reload } = useAsync((signal) => api.overview(signal), 'overview');
  const readiness = useAsync((signal) => api.ready(signal), 'teacher-ready');
  const toast = useToasts((s) => s.show);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [busyChapterId, setBusyChapterId] = useState<number | null>(null);
  const [generatedQuiz, setGeneratedQuiz] = useState<Record<number, QuizQuestion[]>>({});
  const [actionError, setActionError] = useState<string | null>(null);

  const handleGenerateQuiz = async (chapterId: number) => {
    setBusyChapterId(chapterId);
    setActionError(null);
    try {
      const res = await api.generateQuiz(chapterId);
      setGeneratedQuiz((prev) => ({ ...prev, [chapterId]: res.questions }));
      toast(`Generated ${res.questions.length} draft question(s). Review and approve.`);
    } catch (failure) {
      setActionError(errorMessage(failure));
    } finally {
      setBusyChapterId(null);
    }
  };

  const handleApproveQuiz = async (chapterId: number) => {
    const questions = generatedQuiz[chapterId];
    if (!questions) return;
    setBusyChapterId(chapterId);
    setActionError(null);
    try {
      await api.verifyQuiz(chapterId, questions);
      setGeneratedQuiz((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([key]) => Number(key) !== chapterId)),
      );
      toast('Quiz questions verified and saved for students.');
    } catch (failure) {
      setActionError(errorMessage(failure));
    } finally {
      setBusyChapterId(null);
    }
  };

  const handleDeleteChapter = async (chapterId: number) => {
    setBusyChapterId(chapterId);
    setActionError(null);
    try {
      await api.deleteChapter(chapterId);
      setConfirmDeleteId(null);
      toast('Chapter removed.');
      reload();
    } catch (failure) {
      setActionError(errorMessage(failure));
    } finally {
      setBusyChapterId(null);
    }
  };

  return (
    <>
      <PageHeader title="Dashboard" eyebrow="SAHA Teacher" />
      {state.status === 'loading' && <Loading label="Loading your classes…" />}
      {state.status === 'error' && (
        <ErrorState title="Could not load the dashboard." error={state.error} onRetry={reload} />
      )}
      {state.status === 'success' && (
        <div className="dashboard grid-12">
          <motion.section
            className="dash-card dash-card--live"
            aria-labelledby={`${id}-live`}
            style={tilt.style}
            onPointerMove={tilt.onPointerMove}
            onPointerLeave={tilt.onPointerLeave}
          >
            <Radio size={28} aria-hidden="true" className="entry__icon" />
            <h2 id={`${id}-live`}>Live class</h2>
            {state.data.live ? (
              <>
                <p>
                  <span className="badge badge--live">
                    <span className="live-dot" aria-hidden="true" /> Live
                  </span>{' '}
                  {state.data.live.subject}: {state.data.live.chapter_title}, started{' '}
                  {formatDateTime(state.data.live.started_at)}
                </p>
                <motion.span
                  style={pull.style}
                  onPointerMove={pull.onPointerMove}
                  onPointerLeave={pull.onPointerLeave}
                  className="magnetic"
                >
                  <Link className="button" to={`/class/${state.data.live.id}`}>
                    Open the live class <ArrowRight size={18} aria-hidden="true" />
                  </Link>
                </motion.span>
              </>
            ) : (
              <>
                <p>No class is live. Start one and students join with a QR code.</p>
                <StartClass overview={state.data} />
              </>
            )}
          </motion.section>
          <section className="dash-card dash-card--stats" aria-labelledby={`${id}-stats`}>
            <h2 id={`${id}-stats`}>Class progress</h2>
            <dl className="stats">
              <div>
                <dt>Chapters</dt>
                <dd>
                  <CountUp value={state.data.chapters} level={level} />
                </dd>
              </div>
              <div>
                <dt>Classes held</dt>
                <dd>
                  <CountUp value={state.data.classes_held} level={level} />
                </dd>
              </div>
              <div>
                <dt>Quiz answers</dt>
                <dd>
                  <CountUp value={state.data.answers} level={level} />
                </dd>
              </div>
              <div>
                <dt>Answered correctly</dt>
                <dd>
                  <CountUp
                    value={
                      state.data.answers
                        ? Math.round((state.data.correct / state.data.answers) * 100)
                        : 0
                    }
                    level={level}
                  />
                  %
                </dd>
              </div>
            </dl>
            <p className="field__hint">
              Across every student device together. <Link to="/insights">Topic insights</Link>
            </p>
          </section>
          <section className="dash-card dash-card--recent" aria-labelledby={`${id}-recent`}>
            <h2 id={`${id}-recent`}>Recent uploads</h2>
            {actionError && (
              <p className="field__error" role="alert">
                {actionError}
              </p>
            )}
            {state.data.recent.length === 0 ? (
              <Empty title="No chapters yet.">
                <p>
                  <Link to="/upload">Upload your first chapter</Link>.
                </p>
              </Empty>
            ) : (
              <ul className="record-list">
                {state.data.recent.map((c) => (
                  <li key={c.id}>
                    <div>
                      <span>
                        <strong>{c.title}</strong>
                        <span className="record-list__meta"> · {c.subject}</span>
                      </span>
                      <div className="button-row" style={{ marginTop: '6px' }}>
                        <button
                          type="button"
                          className="chip chip--compact"
                          disabled={busyChapterId === c.id}
                          onClick={() => void handleGenerateQuiz(c.id)}
                        >
                          Generate quiz
                        </button>
                        {generatedQuiz[c.id] && (
                          <button
                            type="button"
                            className="chip chip--compact"
                            disabled={busyChapterId === c.id}
                            onClick={() => void handleApproveQuiz(c.id)}
                          >
                            Approve {generatedQuiz[c.id]?.length ?? 0} questions
                          </button>
                        )}
                        {confirmDeleteId === c.id ? (
                          <>
                            <button
                              type="button"
                              className="chip chip--compact"
                              disabled={busyChapterId === c.id}
                              onClick={() => void handleDeleteChapter(c.id)}
                            >
                              Confirm remove
                            </button>
                            <button
                              type="button"
                              className="chip chip--compact"
                              onClick={() => {
                                setConfirmDeleteId(null);
                              }}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="chip chip--compact"
                            disabled={busyChapterId === c.id}
                            onClick={() => {
                              setConfirmDeleteId(c.id);
                            }}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                    <span className="record-list__meta">{formatDateTime(c.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {readiness.state.status === 'success' && (
            <section className="dash-card dash-card--stats" aria-labelledby={`${id}-system`}>
              <h2 id={`${id}-system`}>System status ({readiness.state.data.environment})</h2>
              <p className="field__hint">
                Database schema v{readiness.state.data.database.schema_version} (
                {readiness.state.data.database.integrity}) · Overall: {readiness.state.data.status}
              </p>
              <ul className="record-list">
                {readiness.state.data.providers.map((p) => (
                  <li key={p.kind}>
                    <span>
                      <strong>{p.name}</strong> ({p.kind})
                    </span>
                    <span className="record-list__meta">
                      {p.state}
                      {p.detail ? ` · ${p.detail}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <StudentDocuments />
          <StudentRecording />
        </div>
      )}
    </>
  );
}

/** Students' own uploads stay private: the console shows only how many, and can delete them all. */
function StudentDocuments() {
  const id = useId();
  const { state, reload } = useAsync((signal) => api.studentDocuments(signal), 'student-docs');
  const [result, setResult] = useState<string | null>(null);
  return (
    <section className="dash-card dash-card--stats" aria-labelledby={`${id}-docs`}>
      <h2 id={`${id}-docs`}>Students’ own documents</h2>
      <p className="field__hint">
        Private to each student’s device. You cannot open them; they are deleted automatically after
        the retention period.
      </p>
      {state.status === 'loading' && <Loading label="Counting documents…" />}
      {state.status === 'error' && (
        <ErrorState title="Could not count documents." error={state.error} onRetry={reload} />
      )}
      {state.status === 'success' && (
        <>
          <p>{state.data.count} document(s) stored.</p>
          {state.data.count > 0 && (
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                if (!window.confirm('Delete every student document on this server?')) return;
                api.deleteStudentDocuments().then(
                  ({ deleted }) => {
                    setResult(`Deleted ${deleted} document(s).`);
                    reload();
                  },
                  (error: unknown) => {
                    setResult(errorMessage(error));
                  },
                );
              }}
            >
              Delete all student documents
            </button>
          )}
        </>
      )}
      <p role="status">{result}</p>
    </section>
  );
}

/** Whether students may use "Record this lesson" (default on; the school can turn it off). */
function StudentRecording() {
  const id = useId();
  const { state, reload } = useAsync((signal) => api.studentRecording(signal), 'student-rec');
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="dash-card dash-card--stats" aria-labelledby={`${id}-rec`}>
      <h2 id={`${id}-rec`}>Student recording</h2>
      {state.status === 'loading' && <Loading label="Loading the setting…" />}
      {state.status === 'error' && (
        <ErrorState title="Could not load the setting." error={state.error} onRetry={reload} />
      )}
      {state.status === 'success' && (
        <label className="choice">
          <input
            type="checkbox"
            checked={state.data.allowed}
            onChange={(e) => {
              setError(null);
              api.setStudentRecording(e.target.checked).then(reload, (cause: unknown) => {
                setError(errorMessage(cause));
              });
            }}
          />{' '}
          Students may record lessons on their own devices (transcript only; the sound is not kept)
        </label>
      )}
      {error && <p className="field__error">{error}</p>}
    </section>
  );
}
