import { describe, expect, it } from 'vitest';
import { migrateProfile } from '../../stores/settings';
import { decideSupports, type AloInput } from '.';
import { resolveOverrides } from './useSupports';

const base: AloInput = {
  pathways: ['non-visual'],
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
const find = (input: AloInput, id: string) => decideSupports(input).find((s) => s.id === id);

describe('Learner Adaptation Profile levels', () => {
  it('resolves temporary over lesson over saved, and names the level that won', () => {
    const { overrides, overrideLevels } = resolveOverrides(
      { 'read-aloud': false, 'key-terms': true },
      { 'read-aloud': true },
      { 'key-terms': false },
    );
    expect(overrides).toEqual({ 'read-aloud': true, 'key-terms': false });
    const support = find({ ...base, overrides, overrideLevels }, 'read-aloud');
    expect(support?.on).toBe(true);
    expect(support?.reasons.at(-1)).toBe('You turned this on for this lesson.');
    expect(find({ ...base, overrides, overrideLevels }, 'key-terms')?.reasons.at(-1)).toBe(
      'You turned this off until you close SAHA.',
    );
  });

  it('keeps an older saved profile and adds lesson-specific choices', () => {
    const migrated = migrateProfile(
      { pathways: ['reading'], overrides: { 'key-terms': false } },
      2,
    );
    expect(migrated.pathways).toEqual(['reading']);
    expect(migrated.overrides).toEqual({ 'key-terms': false });
    expect(migrated.lessonOverrides).toEqual({});
  });
});

describe('ALO rules', () => {
  it('is content-aware: equations bring key terms for non-visual learners', () => {
    const support = find({ ...base, lesson: { equations: 2, figures: 0, tables: 0 } }, 'key-terms');
    expect(support?.on).toBe(true);
    expect(support?.reasons).toContain('This lesson has equations, so key terms are spelled out.');
  });

  it('stacks session feedback and keeps the original text beside simplifications', () => {
    const steps = find({ ...base, sessionFeedback: { smallerChunks: true } }, 'step-sections');
    expect(steps?.on).toBe(true);
    const flow = find({ ...base, pathways: ['reading'] }, 'concept-flow');
    expect(flow?.reasons).toContain('The original text stays one click away.');
  });

  it('cannot be changed by model output: unknown inputs are ignored', () => {
    const withSuggestions = {
      ...base,
      agentSuggestions: [{ id: 'read-aloud', on: false }],
    } as AloInput;
    expect(decideSupports(withSuggestions)).toEqual(decideSupports(base));
  });
});
