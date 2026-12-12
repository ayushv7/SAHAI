import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpeechBadge, speechOriginOf } from '@saha/ui/SpeechBadge';
import { routes } from '../app/router';
import { initialCaptionState } from '../lib/captions';
import { expectNoAxeViolations } from '../test/axe';
import { FakeSocket } from '../test/fakeSocket';
import { fakeFetch, health } from '../test/fixtures';
import { CaptionDisplay } from './CaptionDisplay';

describe('CaptionDisplay and SpeechBadge', () => {
  beforeEach(() => {
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('announces only final caption lines to screen readers, never partials', () => {
    const { container, rerender } = render(
      <CaptionDisplay
        announce
        captions={{
          ...initialCaptionState,
          connection: 'live',
          partial: 'Ohm law states that',
          lines: [{ seq: 1, text: 'Good morning class.', offset_ms: 0 }],
        }}
      />,
    );

    const liveRegion = container.querySelector('[aria-live="polite"]');
    expect(liveRegion).toHaveTextContent('Good morning class.');
    expect(liveRegion).not.toHaveTextContent('Ohm law states that');
    expect(container.querySelector('.captions__current--partial')).toHaveAttribute(
      'aria-hidden',
      'true',
    );

    rerender(
      <CaptionDisplay
        announce
        captions={{
          ...initialCaptionState,
          connection: 'live',
          partial: '',
          lines: [
            { seq: 1, text: 'Good morning class.', offset_ms: 0 },
            { seq: 2, text: 'Current is a flow of charge.', offset_ms: 2000 },
          ],
        }}
      />,
    );
    expect(liveRegion).toHaveTextContent('Current is a flow of charge.');
  });

  it('renders Scripted demo, Local Whisper, and Browser online badges cleanly', () => {
    expect(speechOriginOf({ kind: 'speech', name: 'Scripted lecture', simulated: true })).toBe(
      'scripted',
    );
    expect(speechOriginOf({ kind: 'speech', name: 'Local Whisper', simulated: false })).toBe(
      'local-whisper',
    );
    expect(speechOriginOf({ kind: 'speech', name: 'Browser online', simulated: false })).toBe(
      'browser-online',
    );

    render(
      <div>
        <SpeechBadge origin="scripted" />
        <SpeechBadge origin="local-whisper" />
        <SpeechBadge origin="browser-online" />
      </div>,
    );
    expect(screen.getByText('Scripted demo')).toBeInTheDocument();
    expect(screen.getByText('Local Whisper')).toBeInTheDocument();
    expect(screen.getByText('Browser online')).toBeInTheDocument();
  });

  it('shows Local Whisper in LiveCaptions and omits Speech from Demo mode when simulated is false', async () => {
    const whisperHealth = {
      ...health,
      providers: health.providers.map((p) =>
        p.kind === 'speech'
          ? { kind: 'speech' as const, name: 'Local Whisper', simulated: false }
          : p,
      ),
    };
    vi.stubGlobal('fetch', vi.fn(fakeFetch({ '/api/health': whisperHealth })));
    render(
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/classroom/3'] })} />,
    );

    expect(await screen.findByText('Local Whisper')).toBeInTheDocument();
    const demo = await screen.findByText('Demo mode');
    const panel = demo.closest('details');
    expect(panel).not.toBeNull();
    if (panel) {
      expect(within(panel).queryByText(/Speech to text/)).toBeNull();
    }
    await expectNoAxeViolations();
  });
});
