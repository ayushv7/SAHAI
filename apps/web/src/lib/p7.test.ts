import { describe, expect, it } from 'vitest';
import { chunkLine, keyTermsFrom, markTerms } from './keyTerms';
import { pickShortQuiz } from './quiz/shortQuiz';
import { CachedAnswersTutor, evidenceCoverage } from './tutor/cachedAnswers';
import { migrateProfile, profileStorage } from '../stores/settings';
import { parseClassCode } from '../routes/classroom/JoinClass';
import { sampleQuiz } from '../test/fixtures';
import { chunkWith, sampleChunks, samplePack } from '../test/sampleChapter';

describe('LearnerProfile migration', () => {
  it('keeps old settings, adds profile fields, and makes the old default lesson view automatic', () => {
    const migrated = migrateProfile(
      { textSize: 'large', contrast: 'high', lessonMode: 'listen' },
      1,
    );
    expect(migrated).toMatchObject({
      textSize: 'large',
      contrast: 'high',
      lessonMode: null,
      pathways: [],
      onboarded: false,
      overrides: {},
    });
    expect(migrateProfile({ lessonMode: 'captions' }, 1).lessonMode).toBe('captions');
  });

  it('reads the old settings key once, then writes only the profile', () => {
    localStorage.removeItem('saha.profile');
    localStorage.setItem('saha.settings', '{"state":{"textSize":"large"},"version":1}');
    expect(profileStorage.getItem('saha.profile')).toContain('"textSize":"large"');
    void profileStorage.setItem('saha.profile', '{"state":{},"version":2}');
    expect(localStorage.getItem('saha.settings')).toBeNull();
  });
});

describe('key terms and chunking', () => {
  const terms = keyTermsFrom(sampleQuiz.questions);

  it('takes key terms from quiz topics', () => {
    expect(terms).toEqual(
      expect.arrayContaining([
        'potential difference',
        "ohm's law",
        'series',
        'parallel',
        'circuit',
      ]),
    );
  });

  it('marks whole-word terms, plurals included', () => {
    const marked = markTerms('Circuits in series and in parallel.', [
      'circuit',
      'series',
      'parallel',
    ]);
    expect(marked.filter((s) => s.term).map((s) => s.text)).toEqual([
      'Circuits',
      'series',
      'parallel',
    ]);
    expect(markTerms('seriously', ['series']).some((s) => s.term)).toBe(false);
  });

  it('breaks long caption lines into short chunks at commas', () => {
    expect(
      chunkLine(
        'So if the resistance stays the same and we double the voltage, the current also doubles.',
      ),
    ).toEqual([
      'So if the resistance stays the same',
      'and we double the voltage,',
      'the current also doubles.',
    ]);
  });
});

describe('short quiz', () => {
  const { questions } = sampleQuiz;
  const attempt = (questionId: string, correct: boolean) => {
    const q = questions.find((x) => x.id === questionId);
    if (!q) throw new Error(questionId);
    return {
      id: questionId,
      chapter_id: 1,
      question_id: questionId,
      chosen_index: correct ? q.answer_index : (q.answer_index + 1) % 4,
      correct,
      answered_at: '2026-12-11T09:00:00Z',
    };
  };

  it('puts missed questions first, then untried ones', () => {
    const picked = pickShortQuiz(questions, [
      attempt('ohm-double', false),
      attempt('current-what', true),
    ]);
    expect(picked.map((q) => q.id)).toEqual(['ohm-double', 'current-meter', 'ammeter-series']);
    expect(pickShortQuiz(questions, [])).toHaveLength(3);
  });
});

describe('tutor evidence', () => {
  const tutor = new CachedAnswersTutor(sampleChunks, samplePack.answers, samplePack.provider);

  it('measures how much of the question the passages cover', () => {
    expect(evidenceCoverage('What is Ohm’s law?', [chunkWith('V = IR')])).toBe(1);
    expect(evidenceCoverage('Ohm’s law for quantum computers', [chunkWith('V = IR')])).toBe(0.5);
  });

  it('will not answer when the chapter cannot back the question, and shows the nearest sources', () => {
    const result = tutor.answer('How does Ohm’s law work in quantum computers?');
    expect(result).toMatchObject({ kind: 'no-answer', reason: 'uncovered' });
    expect(result.retrieval.used.length).toBeGreaterThan(0);
    expect(tutor.answer('What is Ohm’s law?').kind).toBe('answer');
  });
});

describe('class codes', () => {
  it('parses the four-digit codes teachers show', () => {
    expect(parseClassCode(' 0003 ')).toBe(3);
    expect(parseClassCode('12-34')).toBe(1234);
    expect(parseClassCode('abc')).toBeNull();
    expect(parseClassCode('0000')).toBeNull();
  });
});
