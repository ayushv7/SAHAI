import { useId } from 'react';
import { Link } from 'react-router';
import { BarChart3 } from 'lucide-react';
import type { QuizAttempt } from '@saha/shared';
import { database, type ChapterBundle } from '../lib/offline/db';
import { attemptsFor, useSync } from '../lib/offline/sync';
import { topicMastery } from '../lib/quiz/mastery';
import { quizScore } from '../lib/quiz/scoring';
import { useAsync } from '../lib/useAsync';
import { CountUp } from '../components/motion/CountUp';
import { PageHeader } from '../components/PageHeader';
import { Empty, ErrorState, Loading } from '../components/Status';
import { MasteryRings } from '../components/quiz/MasteryRings';

interface ChapterProgress {
  bundle: ChapterBundle;
  attempts: QuizAttempt[];
}

async function loadProgress(): Promise<ChapterProgress[]> {
  const bundles = await (await database()).getAll('chapters');
  return Promise.all(
    bundles.map(async (bundle) => ({ bundle, attempts: await attemptsFor(bundle.chapter.id) })),
  );
}

/** Quiz progress for every chapter saved on this device. Works offline. */
export function ProgressPage() {
  const id = useId();
  const version = useSync((s) => s.version);
  const { state, reload } = useAsync(() => loadProgress(), `progress-${version}`);

  return (
    <>
      <PageHeader title="Progress" eyebrow="Self-Learning">
        <p className="lede">Your quiz results on this device, by chapter and topic.</p>
      </PageHeader>
      {state.status === 'loading' && <Loading label="Loading your progress…" />}
      {state.status === 'error' && (
        <ErrorState title="Could not load your progress." error={state.error} onRetry={reload} />
      )}
      {state.status === 'success' &&
        (state.data.length === 0 ? (
          <Empty title="No progress yet." icon={BarChart3}>
            <p>
              Open a chapter in <Link to="/learn">Self-Learning</Link> and take its quiz. Your
              results show up here.
            </p>
          </Empty>
        ) : (
          state.data.map(({ bundle, attempts }) => {
            const score = quizScore(bundle.quiz.questions, attempts);
            return (
              <section
                key={bundle.chapter.id}
                className="section progress-chapter"
                aria-labelledby={`${id}-${bundle.chapter.id}`}
              >
                <h2 id={`${id}-${bundle.chapter.id}`}>
                  <Link to={`/learn/${bundle.chapter.id}`}>{bundle.chapter.title}</Link>
                </h2>
                <p className="progress-chapter__score">
                  <CountUp value={score.correct} /> of {score.total} correct
                  <span className="record-list__meta"> · {bundle.chapter.subject}</span>
                </p>
                {score.answered > 0 ? (
                  <MasteryRings
                    mastery={topicMastery(bundle.quiz.questions, attempts)}
                    chapterId={bundle.chapter.id}
                  />
                ) : (
                  <p>
                    <Link to={`/learn/${bundle.chapter.id}/quiz`}>Take the quiz</Link> to see your
                    topics.
                  </p>
                )}
              </section>
            );
          })
        ))}
    </>
  );
}
