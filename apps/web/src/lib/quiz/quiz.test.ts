import { describe, expect, it } from 'vitest';
import type { QuizAttempt } from '@saha/shared';
import { reviseNext, topicMastery } from './mastery';
import { isCorrect, latestAttempts, quizScore } from './scoring';
import { sampleQuiz } from '../../test/fixtures';
import { sampleChunks } from '../../test/sampleChapter';
import { questionCitation } from '../../components/quiz/QuizRunner';

const { questions } = sampleQuiz;
let clock = 0;
function answer(questionId: string, correct: boolean): QuizAttempt {
  const q = questions.find((x) => x.id === questionId);
  if (!q) throw new Error(questionId);
  clock += 1;
  return {
    id: `${questionId}-${clock}`,
    chapter_id: 1,
    question_id: questionId,
    chosen_index: correct ? q.answer_index : (q.answer_index + 1) % q.options.length,
    correct,
    answered_at: new Date(Date.UTC(2026, 11, 11, 9, 0, clock)).toISOString(),
  };
}

describe('scoring', () => {
  it('checks answers and scores the latest attempt at each question', () => {
    const q = questions[0];
    if (!q) throw new Error('no questions');
    expect(isCorrect(q, q.answer_index)).toBe(true);
    const attempts = [
      answer('ohm-equation', false),
      answer('ohm-equation', true),
      answer('pd-unit', false),
    ];
    expect(latestAttempts(attempts).get('ohm-equation')?.chosen_index).toBe(0);
    expect(quizScore(questions, attempts)).toEqual({ total: 10, answered: 2, correct: 1 });
    expect(quizScore(questions, [])).toEqual({ total: 10, answered: 0, correct: 0 });
  });
});

describe('mastery', () => {
  it('groups by topic in quiz order', () => {
    const mastery = topicMastery(questions, [answer('ohm-equation', true)]);
    expect(mastery.map((m) => [m.topic, m.total])).toEqual([
      ['Current', 3],
      ['Circuits', 1],
      ['Potential difference', 2],
      ['Resistance', 1],
      ["Ohm's law", 2],
      ['Series and parallel', 1],
    ]);
    expect(mastery.find((m) => m.topic === "Ohm's law")).toMatchObject({
      correct: 1,
      mastery: 0.5,
      page: 2,
    });
  });

  it('revises the weakest topic, known gaps before untried ones', () => {
    const allRightExceptResistance = questions.map((q) => answer(q.id, q.topic !== 'Resistance'));
    expect(reviseNext(topicMastery(questions, allRightExceptResistance))?.topic).toBe('Resistance');
    const oneWrong = [answer('switch-open', false)];
    expect(reviseNext(topicMastery(questions, oneWrong))?.topic).toBe('Circuits');
    const perfect = questions.map((q) => answer(q.id, true));
    expect(reviseNext(topicMastery(questions, perfect))).toBeNull();
  });

  it('cites the exact sentence each explanation restates', () => {
    for (const q of questions) {
      const citation = questionCitation(q, sampleChunks);
      expect(citation?.page, q.id).toBe(q.page);
      const chunk = sampleChunks.find((c) => c.id === citation?.chunkId);
      expect(
        citation && chunk ? chunk.text.slice(citation.start, citation.end).length : 0,
      ).toBeLessThan(chunk?.text.length ?? 0);
    }
  });
});
