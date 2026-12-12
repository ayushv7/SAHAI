import type { QuizAttempt, QuizQuestion } from '@saha/shared';

/** Each question's most recent attempt. */
export function latestAttempts(attempts: QuizAttempt[]): Map<string, QuizAttempt> {
  const latest = new Map<string, QuizAttempt>();
  for (const attempt of attempts) {
    const seen = latest.get(attempt.question_id);
    if (!seen || attempt.answered_at > seen.answered_at) latest.set(attempt.question_id, attempt);
  }
  return latest;
}

export function isCorrect(question: QuizQuestion, chosen: number): boolean {
  return question.answer_index === chosen;
}

export interface Score {
  total: number;
  answered: number;
  correct: number;
}

/** Score on the latest attempt at each question. */
export function quizScore(questions: QuizQuestion[], attempts: QuizAttempt[]): Score {
  const latest = latestAttempts(attempts);
  let answered = 0;
  let correct = 0;
  for (const q of questions) {
    const attempt = latest.get(q.id);
    if (!attempt) continue;
    answered += 1;
    if (isCorrect(q, attempt.chosen_index)) correct += 1;
  }
  return { total: questions.length, answered, correct };
}
