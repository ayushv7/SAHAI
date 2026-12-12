import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import lecture from '../../../../../fixtures/lecture/electric-circuits.json';
import { api } from '../../lib/api';
import { playbackAt } from '../../lib/lecturePlayback';
import { useAsync } from '../../lib/useAsync';
import { useCaptions } from '../../lib/useCaptions';
import { useConnectivity } from '../../stores/network';
import { reducedMotion } from '../../lib/motion';

const TICK_MS = 100;

function LiveClass({ sessionId, title }: { sessionId: number; title: string }) {
  const captions = useCaptions(sessionId);
  const latest = captions.partial || captions.lines.at(-1)?.text || 'Waiting for the teacher…';
  return (
    <>
      <p className="hero-captions__label">
        <span className="badge badge--live">Live now</span> {title}.{' '}
        <Link to={`/classroom/${sessionId}`}>Open full captions</Link>
      </p>
      <div className="captions hero-captions__box">
        <ol className="captions__history">
          {captions.lines.slice(-2).map((l) => (
            <li key={l.seq}>{l.text}</li>
          ))}
        </ol>
        <p className="captions__current">{latest}</p>
      </div>
    </>
  );
}

function ScriptedDemo() {
  const id = useId();
  const reduce = reducedMotion();
  const [elapsed, setElapsed] = useState(0);
  // Auto-plays, with Pause (WCAG 2.2.2); waits for Play when reduced motion is requested.
  const [playing, setPlaying] = useState(!reduce);
  const view = playbackAt(lecture.lines, elapsed);

  useEffect(() => {
    if (!playing || view.finished) return;
    const timer = window.setInterval(() => {
      setElapsed((ms) => ms + TICK_MS);
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [playing, view.finished]);

  return (
    <>
      <p className="hero-captions__label" id={`${id}-label`}>
        <span className="badge badge--simulated">Demo</span> A scripted lecture, captioned in this
        browser. In this build, class captions also come from this script (see Demo mode).
      </p>
      {/* Visual demo only: screen readers get the full script below instead of a running stream. */}
      <div className="captions hero-captions__box" aria-hidden="true">
        <ol className="captions__history">
          {view.done.slice(-2).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
        <p className={playing ? 'captions__current answer--streaming' : 'captions__current'}>
          {view.current || (view.finished ? 'End of the demo lecture.' : '…')}
        </p>
      </div>
      <div className="button-row hero-captions__controls">
        <button
          type="button"
          className="button button--secondary button--compact"
          aria-describedby={`${id}-label`}
          onClick={() => {
            if (view.finished) {
              setElapsed(0);
              setPlaying(true);
            } else setPlaying(!playing);
          }}
        >
          {view.finished ? 'Replay' : playing ? 'Pause' : 'Play'}
        </button>
        <details className="hero-captions__script">
          <summary>Read the whole script</summary>
          <ol>
            {lecture.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </details>
      </div>
    </>
  );
}

/** Landing hero: real captions if a class is live, otherwise a labelled scripted demo. */
export function HeroCaptions() {
  const { server } = useConnectivity();
  const { state } = useAsync(
    (signal) => (server ? api.sessions('live', signal) : Promise.resolve([])),
    `hero-live-${String(server)}`,
  );
  const live = state.status === 'success' ? state.data[0] : undefined;
  return (
    <section className="hero-captions" aria-label="Live caption demo">
      {live ? <LiveClass sessionId={live.id} title={live.chapter_title} /> : <ScriptedDemo />}
    </section>
  );
}
