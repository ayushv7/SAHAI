import { useId, useState } from 'react';
import { motion } from 'motion/react';
import { BarChart3 } from 'lucide-react';
import type { ChapterSummary } from '@saha/shared';
import { CountUp } from '@saha/ui/CountUp';
import { DURATION, EASE_OUT } from '@saha/ui/motion';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { useMotionLevel } from '../lib/useMotionLevel';
import { PageHeader } from '../components/PageHeader';
import { Empty, ErrorState, Loading } from '../components/Status';

function ChapterInsightsView({ chapter }: { chapter: ChapterSummary }) {
  const level = useMotionLevel();
  const { state, reload } = useAsync(
    (signal) => api.insights(chapter.id, signal),
    `insights-${chapter.id}`,
  );
  if (state.status === 'loading') return <Loading label="Loading insights…" />;
  if (state.status === 'error') {
    return <ErrorState title="Could not load insights." error={state.error} onRetry={reload} />;
  }
  const { answers, topics } = state.data;
  const weakTopics = topics.filter((t) => t.answers > 0 && t.correct / t.answers < 0.7);
  if (answers === 0) {
    return (
      <Empty title="No quiz answers for this chapter yet." icon={BarChart3}>
        <p>Answers arrive as students’ devices sync with the school server.</p>
      </Empty>
    );
  }
  return (
    <section aria-labelledby="topics-title">
      <h2 id="topics-title">Topic mastery across the class</h2>
      <p>
        From <CountUp value={answers} level={level} /> answers, all devices together.
      </p>
      {weakTopics.length > 0 && (
        <p className="field__hint" role="status">
          Class revision suggestion: revisit {weakTopics.map((t) => t.topic).join(', ')}.
        </p>
      )}
      <ul className="insight-bars">
        {topics.map((t) => {
          const percent = t.answers ? Math.round((t.correct / t.answers) * 100) : 0;
          return (
            <li key={t.topic}>
              <span className="insight-bars__topic">{t.topic}</span>
              <span className="bar bar--wide" aria-hidden="true">
                <motion.span
                  className="bar__fill"
                  initial={{ width: 0 }}
                  animate={{ width: `${percent}%` }}
                  transition={{ duration: DURATION.lg / 1000, ease: EASE_OUT }}
                />
              </span>
              <span className="insight-bars__value">
                {t.answers === 0
                  ? 'No answers yet'
                  : `${percent}% correct (${t.correct} of ${t.answers})`}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** How the class is doing by topic. Aggregate only: there is no per-student data to rank. */
export function Insights() {
  const id = useId();
  const chapters = useAsync((signal) => api.chapters(signal), 'insight-chapters');
  const [chosen, setChosen] = useState<number | null>(null);
  const list = chapters.state.status === 'success' ? chapters.state.data : [];
  const selected = list.find((c) => c.id === chosen) ?? list[0];

  return (
    <>
      <PageHeader title="Class insights" eyebrow="Teacher">
        <p className="lede">
          Topic mastery for the whole class, so you know what to revisit. SAHA keeps no individual
          results and never ranks students.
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
      {chapters.state.status === 'success' &&
        (chapters.state.data.length === 0 ? (
          <Empty title="No chapters yet." />
        ) : (
          <>
            <div className="field">
              <label htmlFor={`${id}-chapter`}>Chapter</label>
              <select
                id={`${id}-chapter`}
                value={selected?.id ?? ''}
                onChange={(e) => {
                  setChosen(Number(e.target.value));
                }}
              >
                {chapters.state.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.subject}: {c.title}
                  </option>
                ))}
              </select>
            </div>
            {selected && <ChapterInsightsView key={selected.id} chapter={selected} />}
          </>
        ))}
    </>
  );
}
