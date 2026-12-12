import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Diagram, DiagramSet } from '@saha/shared';
import { routes } from '../../app/router';
import { useSettings } from '../../stores/settings';
import { expectNoAxeViolations } from '../../test/axe';
import { chapter, fakeFetch, sampleDiagrams } from '../../test/fixtures';
import { workingDiagrams } from '../diagram/diagramQuality';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

class FakeSpeechSynthesisUtterance {
  text: string;
  rate = 1;
  voice: unknown = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

describe('Navbar voice navigation, adaptive comfort loop & clean inline diagrams', () => {
  beforeEach(() => {
    localStorage.clear();
    useSettings.setState({
      pathways: ['focus'],
      onboarded: true,
      overrides: {},
      lessonOverrides: {},
      textSize: 'large',
      contrast: 'standard',
      spacing: 'standard',
      readingWidth: 'standard',
      captionSize: 'standard',
      textLevel: 3,
      highlightLevel: 2,
      contrastLevel: 2,
      adaptiveCheckinEnabled: true,
      adaptiveCheckinIntervalS: 15,
      sensorySettled: { text: false, highlight: false, contrast: false },
      sensoryHistory: [],
    });
    vi.stubGlobal('speechSynthesis', {
      speak: vi.fn(),
      cancel: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      getVoices: () => [],
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal('SpeechSynthesisUtterance', FakeSpeechSynthesisUtterance);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('captures audio from the navbar button / Alt+Shift+V shortcut and navigates to AI target route', async () => {
    const audioUploads: FormData[] = [];
    const baseFetch = fakeFetch();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === '/api/voice/navigate-audio' && init?.body instanceof FormData) {
          audioUploads.push(init.body);
          return json({
            transcript: 'Take me to my documents page',
            resolved: true,
            route: '/learn/documents',
            title: 'My documents',
            reason: 'Matched documents upload page.',
            confidence: 0.92,
            origin: 'local-ai',
          });
        }
        return baseFetch(url, init);
      }),
    );

    const stopTracks = vi.fn();
    Object.defineProperty(window.navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn(() =>
          Promise.resolve({
            getTracks: () => [{ stop: stopTracks }],
          }),
        ),
      },
      configurable: true,
    });
    class FakeMediaRecorder {
      mimeType = 'audio/webm';
      state = 'inactive';
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = 'recording';
        this.ondataavailable?.({ data: new Blob([new Uint8Array(256)], { type: 'audio/webm' }) });
      }
      stop() {
        this.state = 'inactive';
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);

    const user = userEvent.setup();
    const router = createMemoryRouter(routes, { initialEntries: ['/learn'] });
    render(<RouterProvider router={router} />);

    const voiceBtn = await screen.findByRole('button', { name: 'Voice go' });
    await user.click(voiceBtn);

    expect(await screen.findByRole('region', { name: 'Voice navigation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Stop & go/i })).toBeInTheDocument();

    // Pressing Alt+Shift+V stops capture, sends recorded audio, and navigates to /learn/documents.
    fireEvent.keyDown(window, { key: 'V', altKey: true, shiftKey: true });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/learn/documents');
    });
    expect(audioUploads).toHaveLength(1);
    expect(stopTracks).toHaveBeenCalled();
  });

  it('asks sensory comfort every 15s for the active profile and applies 1..5 rating changes site-wide', async () => {
    vi.useFakeTimers();
    const tuneCalls: unknown[] = [];
    const baseFetch = fakeFetch();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === '/api/adaptive/tune' && typeof init?.body === 'string') {
          const parsed = JSON.parse(init.body) as { property: string; rating: number };
          tuneCalls.push(parsed);
          return json({
            property: parsed.property,
            new_level: 1,
            direction: -1,
            settled: false,
            reason: 'Softened contrast glare for your Focus & sensory profile.',
            origin: 'local-ai',
          });
        }
        return baseFetch(url, init);
      }),
    );

    const router = createMemoryRouter(routes, { initialEntries: ['/learn/1'] });
    render(<RouterProvider router={router} />);

    // Allow initial async route hydration to settle cleanly, then advance the 15s comfort timer.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_200);
    });

    const region = screen.getByRole('region', { name: /Focus & sensory profile/i });
    expect(region).toBeInTheDocument();

    // Rate "2" -> invokes /api/adaptive/tune and updates root dataset sensory attribute live.
    await act(async () => {
      fireEvent.click(within(region).getByRole('button', { name: '2' }));
      await Promise.resolve();
    });

    expect(tuneCalls).toHaveLength(1);
    expect(document.documentElement.dataset.sensoryContrast).toBe('1');
    expect(
      within(region).getByText(/Softened contrast glare for your Focus & sensory profile/i),
    ).toBeInTheDocument();
  });

  it('filters out broken/cluttered diagrams and weaves working diagram analyses between analyzed text and transcripts', async () => {
    const baseDiag = sampleDiagrams.diagrams[0];
    if (!baseDiag) throw new Error('Expected sample diagram fixture');
    const workingDiagram: Diagram = {
      ...baseDiag,
      id: 'p1-clean',
      title: 'Fig. 1: Clean Series Circuit',
      page: 1,
      status: 'complete',
      explanation: {
        purpose: 'Shows how the battery drives current through R1.',
        how_it_works: 'Closed loop connects source and resistor.',
        narrative: 'Series loop.',
        uncertainties: [],
        missing_info: [],
      },
    };
    const brokenDiagram: Diagram = {
      id: 'p1-broken',
      title: 'Broken failed artifact',
      page: 1,
      summary: 'Analyzing diagram locally…',
      status: 'failed',
      error_code: 'vision_failed',
      nodes: [],
      edges: [],
    };
    const unavailDiagram: Diagram = {
      id: 'p1-unavail',
      title: 'Unavailable stub',
      page: 1,
      summary: 'Detailed connectivity could not be verified from this image.',
      status: 'model_unavailable',
      nodes: [],
      edges: [],
    };
    const emptyStub: Diagram = {
      id: 'p1-empty',
      title: 'Queued region',
      page: 1,
      summary: 'Queued',
      status: 'queued',
      nodes: [],
      edges: [],
    };

    const mixedSet: DiagramSet = {
      extractor: { kind: 'diagram', name: 'Local Vision + OCR', simulated: false },
      diagrams: [workingDiagram, brokenDiagram, unavailDiagram, emptyStub],
    };

    expect(workingDiagrams(mixedSet.diagrams).map((d) => d.id)).toEqual(['p1-clean']);

    const baseFetch = fakeFetch({ '/api/chapters/1/diagrams': mixedSet });
    vi.stubGlobal('fetch', vi.fn(baseFetch));

    // Switch to Listen view to inspect inline weaving inside ChapterText before Class transcripts.
    useSettings.setState({ lessonMode: 'listen' });

    const router = createMemoryRouter(routes, { initialEntries: ['/learn/1'] });
    const { container } = render(<RouterProvider router={router} />);

    await screen.findByRole('heading', { level: 1, name: chapter.title });
    const inlineFig = await screen.findByLabelText(/Diagram: Fig\. 1: Clean Series Circuit/i);
    expect(inlineFig).toBeInTheDocument();
    expect(screen.queryByText('Broken failed artifact')).not.toBeInTheDocument();
    expect(screen.queryByText('Unavailable stub')).not.toBeInTheDocument();
    expect(screen.queryByText('Queued region')).not.toBeInTheDocument();

    // Confirm inline diagram sits INSIDE Chapter text (after Page 1 chunk and BEFORE Class transcripts).
    const p1Text = screen.getByText('An electric current is a flow of charge.');
    const transcriptsHeading = screen.getByRole('heading', { level: 2, name: 'Class transcripts' });
    expect(
      Boolean(p1Text.compareDocumentPosition(inlineFig) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
    expect(
      Boolean(
        inlineFig.compareDocumentPosition(transcriptsHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    // Side panel only links the working diagram too (no broken clutter).
    const sidebar = container.querySelector('#diagrams');
    expect(sidebar).not.toBeNull();
    expect(
      within(sidebar as HTMLElement).getByRole('link', {
        name: /Explore.*Fig\. 1: Clean Series Circuit/i,
      }),
    ).toBeInTheDocument();
    expect(
      within(sidebar as HTMLElement).queryByText('Broken failed artifact'),
    ).not.toBeInTheDocument();

    await expectNoAxeViolations();
  });

  it('supports extreme page awareness: answers what buttons are here, scrolls, and clicks on-page controls', async () => {
    const scrollBySpy = vi.fn();
    Object.defineProperty(window, 'scrollBy', { value: scrollBySpy, configurable: true });
    const baseFetch = fakeFetch();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === '/api/voice/navigate' && typeof init?.body === 'string') {
          const payload = JSON.parse(init.body) as {
            transcript: string;
            page_context?: { controls?: { id: string; label: string }[]; page_title?: string };
          };
          const controls = payload.page_context?.controls ?? [];
          if (/what buttons/i.test(payload.transcript)) {
            return json({
              transcript: payload.transcript,
              action: 'answer',
              resolved: true,
              title: payload.page_context?.page_title ?? 'Page',
              reason: `Buttons: ${controls.map((c) => c.label).join(', ')}`,
              answer_text: `Buttons on ${payload.page_context?.page_title}: ${controls
                .map((c) => c.label)
                .join(', ')}`,
              speak: true,
              confidence: 0.92,
              origin: 'local-ai',
            });
          }
          if (/scroll down/i.test(payload.transcript)) {
            return json({
              transcript: payload.transcript,
              action: 'scroll',
              resolved: true,
              title: 'Scroll down',
              reason: 'Scrolled down on this page.',
              scroll_direction: 'down',
              confidence: 0.95,
              origin: 'local-ai',
            });
          }
          const target = controls.find((c) => /Turn on read aloud/i.test(c.label));
          if (target) {
            return json({
              transcript: payload.transcript,
              action: 'click_control',
              resolved: true,
              title: target.label,
              reason: `Clicked ${target.label}.`,
              target_control_id: target.id,
              confidence: 0.94,
              origin: 'local-ai',
            });
          }
        }
        return baseFetch(url, init);
      }),
    );

    // Ensure no mediaDevices so Voice go opens typed command panel immediately for keyboard/screen tests.
    Object.defineProperty(window.navigator, 'mediaDevices', {
      value: undefined,
      configurable: true,
    });
    useSettings.setState({ lessonMode: 'listen', readAloud: false });

    const user = userEvent.setup();
    const router = createMemoryRouter(routes, { initialEntries: ['/learn/1'] });
    render(<RouterProvider router={router} />);

    await screen.findByRole('heading', { level: 1, name: chapter.title });
    await user.click(screen.getByRole('button', { name: 'Voice go' }));
    const cmdInput = screen.getByRole('textbox', {
      name: /Type a command or question about this page/i,
    });

    // 1. Ask what buttons exist on the live page -> answers accurately from DOM snapshot!
    await user.type(cmdInput, 'what buttons are here');
    await user.click(screen.getByRole('button', { name: /^Go$/ }));
    const voiceRegion = screen.getByRole('region', { name: 'Voice navigation' });
    expect(
      await within(voiceRegion).findByText(/Buttons on Electric circuits:.*Turn on read aloud/i),
    ).toBeInTheDocument();

    // 2. Scroll command executes window scroll cleanly!
    await user.clear(cmdInput);
    await user.type(cmdInput, 'scroll down');
    await user.click(screen.getByRole('button', { name: /^Go$/ }));
    await waitFor(() => {
      expect(scrollBySpy).toHaveBeenCalled();
    });

    // 3. Click an actual live button on the page ("Turn on read aloud") via voice command!
    await user.click(screen.getByRole('button', { name: 'Voice go' }));
    const cmdInput2 = screen.getByRole('textbox', {
      name: /Type a command or question about this page/i,
    });
    await user.clear(cmdInput2);
    await user.type(cmdInput2, 'click Turn on read aloud');
    await user.click(screen.getByRole('button', { name: /^Go$/ }));
    expect(await screen.findByRole('group', { name: 'Read aloud' })).toBeInTheDocument();
  });
});
