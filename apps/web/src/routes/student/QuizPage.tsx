import { useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { loadChapterBundle, type LoadedBundle } from '../../lib/offline/chapters';
import { useAsync } from '../../lib/useAsync';
import { useIdParam } from '../../lib/params';
import { useCitation } from '../../stores/citation';
import { PageHeader } from '../../components/PageHeader';
import { Empty, ErrorState, Loading } from '../../components/Status';
import { QuizRunner } from '../../components/quiz/QuizRunner';
import { SourcePane } from '../../components/tutor/SourcePane';
import { WhyThisIsOn } from '../../components/profile/WhyThisIsOn';
import { useSupports } from '../../lib/alo/useSupports';
import { masterySummary, topicMastery } from '../../lib/quiz/mastery';
import { keyTermsFrom } from '../../lib/keyTerms';
import { MasteryRings } from '../../components/quiz/MasteryRings';
import { pickShortQuiz } from '../../lib/quiz/shortQuiz';
import { useAttempts } from '../../lib/quiz/useAttempts';
import { attemptsFor } from '../../lib/offline/sync';
import type { QuizAttempt } from '@saha/shared';
import { NotFound } from '../NotFound';

function Quiz({
  bundle,
  topic,
}: {
  bundle: LoadedBundle & { attempts: QuizAttempt[] };
  topic: string | null;
}) {
  const { chapter, quiz } = bundle;
  const citation = useCitation((s) => s.open);
  const closeCitation = useCitation((s) => s.close);
  const id = useId();
  const attempts = useAttempts(chapter.id);
  const supports = useSupports('quiz', masterySummary(quiz.questions, attempts), chapter.id);
  const short = !topic && supports.on('short-quiz');
  // Choose the short quiz from the attempts saved when the page opened, then keep it fixed,
  // so answering does not reshuffle the questions.
  const [shortSet] = useState(() => pickShortQuiz(quiz.questions, bundle.attempts));
  const questions = topic
    ? quiz.questions.filter((q) => q.topic === topic)
    : short
      ? shortSet
      : quiz.questions;

  useEffect(
    () => () => {
      closeCitation({ restoreFocus: false });
    },
    [closeCitation],
  );

  return (
    <>
      <PageHeader
        title={topic ? `Practise: ${topic}` : short ? 'Short quiz' : 'Practice quiz'}
        eyebrow={`${chapter.subject} · ${chapter.title}`}
      >
        <p className="saved">
          {bundle.from === 'device'
            ? 'Offline: using the quiz saved on this device.'
            : 'Saved on this device, so it works offline.'}
          {quiz.source_label ? ` · ${quiz.source_label}` : ''}
        </p>
      </PageHeader>
      {questions.length === 0 ? (
        <Empty title="There is no quiz for this chapter yet.">
          <p>
            <Link to={`/learn/${chapter.id}`}>Back to the chapter</Link>
          </p>
        </Empty>
      ) : (
        <div className="quiz-layout">
          <div className="quiz-layout__main">
            {short && (
              <p className="field__hint">
                {questions.length} questions, starting with what to revise. See “Why this is on”.
              </p>
            )}
            <QuizRunner
              key={topic ?? (short ? 'short' : 'all')}
              audio={supports.on('audio-quiz')}
              large={supports.on('large-question')}
              textFeedback={supports.on('text-feedback')}
              chunkTerms={supports.on('chunked-questions') ? keyTermsFrom(quiz.questions) : null}
              revealOptions={supports.on('reveal-options')}
              noTimer={supports.on('no-motion') || supports.on('short-quiz')}
              checkpoints={supports.on('reveal-options')}
              resultsExtra={
                <WhyThisIsOn supports={supports.inContext} open lessonId={chapter.id} />
              }
              chapterId={chapter.id}
              questions={questions}
              allQuestions={quiz.questions}
              chunks={chapter.chunks}
            />
          </div>
          <aside className="quiz-layout__side" aria-label="Mastery and sources">
            {citation && <SourcePane chapter={chapter} citation={citation} />}
            <section className="side-panel" aria-labelledby={`${id}-mastery`}>
              <h2 id={`${id}-mastery`}>Your mastery</h2>
              {attempts.length === 0 ? (
                <p className="field__hint">Topic rings fill in as you answer.</p>
              ) : (
                <MasteryRings
                  mastery={topicMastery(quiz.questions, attempts)}
                  chapterId={chapter.id}
                />
              )}
            </section>
            <WhyThisIsOn supports={supports.inContext} lessonId={chapter.id} />
          </aside>
        </div>
      )}
    </>
  );
}

export function QuizPage() {
  const chapterId = useIdParam('chapterId');
  const [params] = useSearchParams();
  const { state, reload } = useAsync(
    async (signal) => {
      if (!chapterId) throw new Error('Bad id');
      const bundle = await loadChapterBundle(chapterId, signal);
      return { ...bundle, attempts: await attemptsFor(chapterId) };
    },
    `quiz-${String(chapterId)}`,
  );
  if (chapterId === null) return <NotFound />;
  if (state.status === 'loading') return <Loading label="Loading the quiz…" />;
  if (state.status === 'error') {
    return <ErrorState title="Could not load the quiz." error={state.error} onRetry={reload} />;
  }
  return <Quiz bundle={state.data} topic={params.get('topic')} />;
}
