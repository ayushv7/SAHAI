import type { QuizAttempt, QuizQuestion } from '@saha/shared';
import { latestAttempts } from './scoring';

/**
 * A short quiz for revision: questions answered wrongly last time first, then ones not yet tried,
 * then the rest, each group in quiz order.
 */
export function pickShortQuiz(
  questions: QuizQuestion[],
  attempts: QuizAttempt[],
  size = 3,
): QuizQuestion[] {
  const latest = latestAttempts(attempts);
  const rank = (q: QuizQuestion) => {
    const attempt = latest.get(q.id);
    if (!attempt) return 1;
    return attempt.chosen_index === q.answer_index ? 2 : 0;
  };
  return questions
    .map((q, order) => ({ q, order, rank: rank(q) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, size)
    .map((x) => x.q);
}
