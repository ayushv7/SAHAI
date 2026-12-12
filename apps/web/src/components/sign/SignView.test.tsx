import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SignGlossResponse, TranscriptLine } from '@saha/shared';
import { decideSupports } from '../../lib/alo';
import { useSettings } from '../../stores/settings';
import { expectNoAxeViolations } from '../../test/axe';
import { fakeFetch } from '../../test/fixtures';
import { SIGN_LABEL, SignView, lineToSign, steps } from './SignView';

const line = (seq: number, text: string): TranscriptLine => ({ seq, text, offset_ms: seq * 1000 });
const LINES = [line(1, 'Current flows.'), line(2, 'In a closed loop.')];
const GLOSS: SignGlossResponse = {
  language: 'isl',
  glossed_by: 'word-order',
  tokens: [
    { gloss: 'CURRENT', fingerspell: false, clip_url: '/api/sign/clips/1' },
    { gloss: 'FLOWS', fingerspell: true },
  ],
};

describe('Experimental sign view', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('signs finished lines only, one behind the newest until the class ends', () => {
    expect(lineToSign(LINES.slice(0, 1), false)).toBeNull();
    expect(lineToSign(LINES, false)?.seq).toBe(1);
    expect(lineToSign(LINES, true)?.seq).toBe(2);
  });

  it('fingerspells words without a verified clip', () => {
    expect(steps(GLOSS.tokens).map((s) => s.letter ?? s.token.gloss)).toEqual([
      'CURRENT',
      'F',
      'L',
      'O',
      'W',
      'S',
    ]);
  });

  it('is offered to Deaf & HoH learners but stays off until they turn it on', () => {
    const base = {
      mastery: null,
      connectivity: { internet: true, server: true },
      device: {
        speechSynthesis: true,
        speechRecognition: false,
        reducedMotion: false,
        narrowScreen: false,
      },
      overrides: {},
    };
    const sign = decideSupports({ ...base, pathways: ['deaf-hoh'] }).find(
      (s) => s.id === 'sign-view',
    );
    expect(sign?.on).toBe(false);
    expect(sign?.reasons[0]).toMatch(/experimental/);
    const on = decideSupports({
      ...base,
      pathways: ['deaf-hoh'],
      overrides: { 'sign-view': true },
    });
    expect(on.find((s) => s.id === 'sign-view')?.on).toBe(true);
  });

  it('always carries the label, and shows still keyframes with Motion Off', async () => {
    const fetchMock = vi.fn(fakeFetch({ '/api/sign/gloss': GLOSS }));
    vi.stubGlobal('fetch', fetchMock);
    useSettings.setState({ motion: 'off' });
    render(<SignView lines={LINES} ended={false} />);
    expect(screen.getByText(SIGN_LABEL)).toBeVisible();
    expect(await screen.findByText('CURRENT (clip)')).toBeVisible();
    expect(screen.getByText('FLOWS (fingerspelled: F-L-O-W-S)')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
    expect(screen.getByText(/English word order: no gloss model/)).toBeVisible();
    const body = fetchMock.mock.calls[0]?.[1]?.body;
    expect(typeof body === 'string' && JSON.parse(body)).toEqual({ text: 'Current flows.' });
    await expectNoAxeViolations();
  });
});
