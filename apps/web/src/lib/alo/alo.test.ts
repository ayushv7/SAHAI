import { describe, expect, it } from 'vitest';
import { decideSupports, forContext, isOn, lessonViewFor, type AloInput, type SupportId } from '.';

const base: AloInput = {
  pathways: [],
  mastery: null,
  connectivity: { internet: true, server: true },
  device: {
    speechSynthesis: true,
    speechRecognition: true,
    reducedMotion: false,
    narrowScreen: false,
  },
  overrides: {},
};
const on = (input: Partial<AloInput>) =>
  decideSupports({ ...base, ...input })
    .filter((s) => s.on)
    .map((s) => s.id);

describe('ALO', () => {
  it('turns nothing on without pathways', () => {
    expect(on({})).toEqual([]);
  });

  it.each<[AloInput['pathways'][number], SupportId[]]>([
    [
      'non-visual',
      [
        'announce-lines',
        'read-aloud',
        'diagram-voice',
        'audio-quiz',
        'voice-question',
        'pointer-narration',
      ],
    ],
    ['low-vision', ['large-captions', 'caption-zoom', 'vision-adapt', 'large-question']],
    [
      'deaf-hoh',
      ['captions-primary', 'question-alert', 'isl-slot', 'transcript-first', 'text-feedback'],
    ],
    [
      'reading',
      ['chunked-lines', 'key-terms', 'concept-flow', 'simpler-answers', 'chunked-questions'],
    ],
    [
      'focus',
      ['one-line', 'no-motion', 'step-sections', 'short-quiz', 'checkpoints', 'reveal-options'],
    ],
  ])('maps the %s pathway to its supports', (pathway, expected) => {
    expect(on({ pathways: [pathway] })).toEqual(expected);
  });

  it('combines pathways and explains each reason', () => {
    const supports = decideSupports({ ...base, pathways: ['reading', 'focus'] });
    expect(isOn(supports, 'concept-flow')).toBe(true);
    expect(isOn(supports, 'one-line')).toBe(true);
    expect(supports.find((s) => s.id === 'key-terms')?.reasons).toEqual([
      'You chose the Reading pathway.',
    ]);
  });

  it('brings in simpler answers and a short quiz after missed questions', () => {
    const supports = decideSupports({
      ...base,
      mastery: { answered: 4, correct: 1, weakestTopic: 'Resistance' },
    });
    expect(supports.filter((s) => s.on).map((s) => s.id)).toEqual([
      'simpler-answers',
      'short-quiz',
    ]);
    expect(supports.find((s) => s.id === 'short-quiz')?.reasons[0]).toBe(
      'You got 1 of 4 right on Resistance, so this helps you revise.',
    );
    expect(on({ mastery: { answered: 1, correct: 0, weakestTopic: null } })).toEqual([]);
  });

  it('respects device limits and the network', () => {
    const noVoice = decideSupports({
      ...base,
      pathways: ['non-visual'],
      connectivity: { internet: false, server: true },
    });
    const voice = noVoice.find((s) => s.id === 'voice-question');
    expect(voice?.on).toBe(false);
    expect(voice?.reasons.at(-1)).toMatch(/no internet/);
    expect(
      on({ pathways: ['non-visual'], device: { ...base.device, speechSynthesis: false } }),
    ).not.toContain('read-aloud');
    expect(on({ device: { ...base.device, reducedMotion: true } })).toEqual(['no-motion']);
  });

  it('lets a manual override win over every rule', () => {
    const supports = decideSupports({
      ...base,
      pathways: ['focus'],
      overrides: { 'one-line': false, 'key-terms': true },
    });
    expect(isOn(supports, 'one-line')).toBe(false);
    expect(isOn(supports, 'key-terms')).toBe(true);
    expect(supports.find((s) => s.id === 'one-line')).toMatchObject({ overridden: true });
    expect(supports.find((s) => s.id === 'one-line')?.reasons.at(-1)).toBe('You turned this off.');
  });

  it('is deterministic and filters by screen', () => {
    const input = { ...base, pathways: ['deaf-hoh', 'reading'] as const };
    expect(decideSupports(input)).toEqual(decideSupports(input));
    const quiz = forContext(decideSupports(input), 'quiz').map((s) => s.id);
    expect(quiz).toEqual([
      'audio-quiz',
      'key-terms',
      'simpler-answers',
      'no-motion',
      'short-quiz',
      'large-question',
      'text-feedback',
      'chunked-questions',
      'reveal-options',
      'pointer-narration',
      'explore-by-touch',
    ]);
  });

  it('chooses the lesson view by a fixed priority', () => {
    expect(lessonViewFor(decideSupports(base))).toBe('listen');
    expect(lessonViewFor(decideSupports({ ...base, pathways: ['focus', 'reading'] }))).toBe(
      'concept',
    );
    expect(lessonViewFor(decideSupports({ ...base, pathways: ['reading', 'deaf-hoh'] }))).toBe(
      'captions',
    );
  });
});

describe('ALO quiz rules for every pathway', () => {
  const quizOn = (pathway: AloInput['pathways'][number]) =>
    forContext(decideSupports({ ...base, pathways: [pathway] }), 'quiz')
      .filter((s) => s.on)
      .map((s) => s.id);

  it.each<[AloInput['pathways'][number], SupportId[]]>([
    ['non-visual', ['audio-quiz', 'pointer-narration']],
    ['low-vision', ['large-question']],
    ['deaf-hoh', ['text-feedback']],
    ['reading', ['key-terms', 'simpler-answers', 'chunked-questions']],
    ['focus', ['no-motion', 'short-quiz', 'reveal-options']],
  ])('%s', (pathway, expected) => {
    expect(quizOn(pathway)).toEqual(expected);
  });

  it('keeps the audio quiz off on a device that cannot speak, and lets overrides win', () => {
    const silent = decideSupports({
      ...base,
      pathways: ['non-visual'],
      device: { ...base.device, speechSynthesis: false },
    });
    expect(isOn(silent, 'audio-quiz')).toBe(false);
    const overridden = decideSupports({
      ...base,
      pathways: ['focus'],
      overrides: { 'reveal-options': false },
    });
    expect(isOn(overridden, 'reveal-options')).toBe(false);
  });

  it('combines all five pathways without crashes and explains multi-pathway conflicts/overrides', () => {
    const allFive = decideSupports({
      ...base,
      pathways: ['non-visual', 'low-vision', 'deaf-hoh', 'reading', 'focus'],
      overrides: { 'audio-quiz': false, 'no-motion': false },
    });
    expect(isOn(allFive, 'large-question')).toBe(true);
    expect(isOn(allFive, 'text-feedback')).toBe(true);
    expect(isOn(allFive, 'chunked-questions')).toBe(true);
    expect(isOn(allFive, 'short-quiz')).toBe(true);
    expect(isOn(allFive, 'reveal-options')).toBe(true);
    expect(isOn(allFive, 'audio-quiz')).toBe(false);
    expect(allFive.find((s) => s.id === 'audio-quiz')?.reasons).toEqual([
      'You chose the Non-visual pathway.',
      'You turned this off.',
    ]);
    expect(allFive.every((s) => !s.on || s.reasons.length > 0)).toBe(true);
  });
});
