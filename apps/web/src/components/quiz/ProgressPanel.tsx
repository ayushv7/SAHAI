import { useId } from 'react';
import { Link } from 'react-router';
import type { Quiz } from '@saha/shared';
import { topicMastery } from '../../lib/quiz/mastery';
import { quizScore } from '../../lib/quiz/scoring';
import { useAttempts } from '../../lib/quiz/useAttempts';
import { MasteryRings } from './MasteryRings';

/** Quiz entry point and topic mastery for one chapter, from attempts saved on this device. */
export function ProgressPanel({ chapterId, quiz }: { chapterId: number; quiz: Quiz }) {
  const id = useId();
  const attempts = useAttempts(chapterId);
  if (quiz.questions.length === 0) return null;
  const score = quizScore(quiz.questions, attempts);
  return (
    <section className="section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Your progress</h2>
      <p>
        {score.answered === 0
          ? `${quiz.questions.length} practice questions. Works offline.`
          : `${score.correct} of ${score.total} correct so far.`}
      </p>
      <Link className="button" to={`/learn/${chapterId}/quiz`}>
        {score.answered === 0 ? 'Take the quiz' : 'Practise again'}
      </Link>
      {score.answered > 0 && (
        <MasteryRings mastery={topicMastery(quiz.questions, attempts)} chapterId={chapterId} />
      )}
    </section>
  );
}
