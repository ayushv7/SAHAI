import type { QuizAttempt, QuizQuestion } from '@saha/shared';
import { quizScore, type Score } from './scoring';

export interface TopicMastery extends Score {
  topic: string;
  /** correct / total, 0–1. */
  mastery: number;
  /** Page of the topic's first question, for "Revise next". */
  page: number;
  questionIds: string[];
}

/** Mastery per topic, in the order topics first appear in the quiz. */
export function topicMastery(questions: QuizQuestion[], attempts: QuizAttempt[]): TopicMastery[] {
  const topics = Map.groupBy(questions, (q) => q.topic);
  return [...topics].map(([topic, qs]) => {
    const score = quizScore(qs, attempts);
    return {
      topic,
      ...score,
      mastery: score.total ? score.correct / score.total : 0,
      page: qs[0]?.page ?? 1,
      questionIds: qs.map((q) => q.id),
    };
  });
}

/**
 * The topic to revise next: the least mastered one that is not complete. Topics answered wrongly
 * come before untried ones at the same mastery, because a wrong answer is a known gap.
 */
export function reviseNext(mastery: TopicMastery[]): TopicMastery | null {
  const open = mastery.filter((m) => m.correct < m.total);
  if (open.length === 0) return null;
  const wrong = (m: TopicMastery) => m.answered - m.correct;
  return open.reduce((best, m) =>
    m.mastery < best.mastery || (m.mastery === best.mastery && wrong(m) > wrong(best)) ? m : best,
  );
}

/** Overall mastery for ALO: answered and correct on latest attempts, and the weakest topic. */
export function masterySummary(
  questions: QuizQuestion[],
  attempts: QuizAttempt[],
): { answered: number; correct: number; weakestTopic: string | null } | null {
  const topics = topicMastery(questions, attempts);
  const answered = topics.reduce((n, t) => n + t.answered, 0);
  if (answered === 0) return null;
  const correct = topics.reduce((n, t) => n + t.correct, 0);
  return { answered, correct, weakestTopic: reviseNext(topics)?.topic ?? null };
}
