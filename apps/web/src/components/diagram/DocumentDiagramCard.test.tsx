import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Diagram, DiagramRuntimeHealth, PageLayout } from '@saha/shared';
import { routes } from '../../app/router';
import { getSpeechEngine } from '../../lib/speech/useReadAloud';
import { useSettings } from '../../stores/settings';
import { expectNoAxeViolations } from '../../test/axe';
import { chapter, fakeFetch } from '../../test/fixtures';
import { DocumentDiagramCard } from './DocumentDiagramCard';

const spokenTexts: string[] = [];
const fakeSynth = {
  speak: (u: { text: string }) => {
    spokenTexts.push(u.text);
  },
  cancel: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  getVoices: () => [],
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
};
class FakeUtterance {
  text: string;
  onend: (() => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

const sampleLocalDiagram: Diagram = {
  id: 'p1-d1',
  title: 'Ohm Law Schematic',
  page: 1,
  domain: 'circuit',
  origin: 'local-vision',
  status: 'complete',
  source_type: 'pdf',
  crop_url: '/api/chapters/1/diagrams/p1-d1/crop.png',
  model_id: 'qwen3-vl:2b',
  summary: '6 V battery supplies R1 and ammeter in series with voltmeter across R1.',
  explanation: {
    purpose: 'Demonstrates measuring voltage and current in a series resistor circuit.',
    how_it_works: 'Current leaves the 6 V battery through R1 and the ammeter.',
    directional_flow: 'Battery -> R1 -> Ammeter -> Battery',
    narrative: 'Ohm Law Schematic with 6 V battery and resistor R1.',
    uncertainties: ['Ammeter terminal range marking is faint.'],
    missing_info: [],
  },
  ocr: {
    engine: 'tesseract 5.5.4 + pdf-text',
    status: 'ok',
    mean_confidence: 0.91,
    raw_text: '6 V R1 V A',
    tokens: [
      {
        text: '6 V',
        x0: 10,
        y0: 40,
        x1: 20,
        y1: 55,
        confidence: 0.94,
        line_index: 0,
        source: 'pdf-text',
      },
      {
        text: 'R1',
        x0: 42,
        y0: 12,
        x1: 58,
        y1: 26,
        confidence: 0.9,
        line_index: 0,
        source: 'tesseract',
      },
    ],
  },
  nodes: [
    {
      id: 'bat',
      kind: 'battery',
      label: 'Battery 6 V',
      label_short: '6 V',
      x: 18,
      y: 50,
      verified: false,
      page: 1,
      detail: 'Provides 6 V EMF.',
      ocr_text: '6 V',
      confidence: 0.94,
      verification_state: 'local-vision',
      evidence_basis: 'directly_observed',
      uncertain: false,
      bbox: { x0: 10, y0: 38, x1: 26, y1: 62 },
    },
    {
      id: 'r1',
      kind: 'resistor',
      label: 'Resistor R1',
      label_short: 'R1',
      x: 50,
      y: 20,
      verified: false,
      page: 1,
      detail: 'Resists current flow in the loop.',
      ocr_text: 'R1',
      confidence: 0.9,
      verification_state: 'local-vision',
      evidence_basis: 'directly_observed',
      uncertain: false,
      bbox: { x0: 40, y0: 12, x1: 60, y1: 28 },
    },
  ],
  edges: [
    {
      id: 'e1',
      source: 'bat',
      target: 'r1',
      via: [[18, 20]],
      connection_type: 'wire',
      confidence: 0.88,
      verified: false,
      evidence_basis: 'directly_observed',
      verification_status: 'visually_verified',
      description: 'Top series conductor joins Battery 6 V and Resistor R1.',
    },
  ],
  uncertainties: ['Ammeter terminal range marking is faint.'],
};

const healthOk: DiagramRuntimeHealth = {
  runtime_available: true,
  runtime_name: 'Ollama local vision',
  model_name: 'qwen3-vl:2b',
  model_available: true,
  ocr_available: true,
  ocr_engine: 'tesseract 5.5.4',
  device: 'GPU (cuda)',
  queued_jobs: 0,
  running_jobs: 0,
  pipeline_version: '2.0.0',
};

describe('Local AI diagram UI, accessibility, narration, scroll trigger & error isolation', () => {
  beforeEach(() => {
    spokenTexts.length = 0;
    vi.stubGlobal('speechSynthesis', fakeSynth);
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    useSettings.setState({ autoNarrateDiagramsOnScroll: false });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('18 & 19. Keyboard component selection, OCR panel, uncertainty display, and interruptible narration', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '*',
              element: (
                <main>
                  <h1>Reader</h1>
                  <h2>Page 1</h2>
                  <DocumentDiagramCard
                    chapterId={1}
                    diagram={sampleLocalDiagram}
                    onRetry={onRetry}
                  />
                </main>
              ),
            },
          ],
          { initialEntries: ['/'] },
        )}
      />,
    );

    // Keyboard/click selects component and shows role & relationships.
    const r1Btn = screen.getByRole('button', { name: /^Resistor R1\b/ });
    await user.click(r1Btn);
    expect(r1Btn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Resists current flow in the loop.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Read component' })).toBeVisible();

    // OCR kept separate + uncertainty callout visible.
    expect(screen.getByText(/Extracted OCR text \(separate from AI\)/)).toBeVisible();
    expect(screen.getByText('Ammeter terminal range marking is faint.')).toBeVisible();

    // Start diagram narration -> Pause -> Resume -> interrupted cleanly by external speech.
    await user.click(screen.getByRole('button', { name: 'Read diagram explanation' }));
    expect(spokenTexts.at(-1)).toContain('Ohm Law Schematic');
    expect(spokenTexts.at(-1)).toContain('Battery 6 V');

    await user.click(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByRole('button', { name: 'Resume' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Resume' }));
    expect(screen.getByRole('button', { name: 'Pause' })).toBeVisible();

    // External speech interrupts card playback state cleanly (no overlapping controller state).
    act(() => {
      getSpeechEngine().speak('Tutor answer takes priority.', {
        rate: 1,
        voiceURI: null,
        onEnd: () => undefined,
        onError: () => undefined,
      });
    });
    expect(screen.getByRole('button', { name: 'Read diagram explanation' })).toBeVisible();

    // 16. Retry failed analysis works cleanly.
    await user.click(screen.getByRole('button', { name: 'Re-analyze locally' }));
    expect(onRetry).toHaveBeenCalledWith('p1-d1', 1);

    await expectNoAxeViolations();
  });

  it('15. Student scroll triggers progressive page analysis in real local mode', async () => {
    const pages: PageLayout[] = [
      {
        number: 1,
        width: 600,
        height: 800,
        regions: [],
        kind: 'pdf',
        diagrams: [sampleLocalDiagram],
      },
      { number: 2, width: 600, height: 800, regions: [], kind: 'pdf', diagrams: [] },
    ];
    const analyzeCalls: number[] = [];
    const observedPage2: { cb: IntersectionObserverCallback; el: Element }[] = [];

    class FakeIO {
      cb: IntersectionObserverCallback;
      constructor(cb: IntersectionObserverCallback) {
        this.cb = cb;
      }
      observe(el: Element) {
        if (el.getAttribute('data-page-number') === '2') {
          observedPage2.push({ cb: this.cb, el });
        }
      }
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeIO);

    const baseFetch = fakeFetch({
      '/api/chapters/1/pages': pages,
      '/api/chapters/1/diagrams': {
        extractor: { kind: 'diagram', name: 'Local Vision + OCR', simulated: false },
        diagrams: [sampleLocalDiagram],
      },
      '/api/diagrams/health': healthOk,
      '/api/chapters/1/diagrams/jobs': [],
    });

    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === '/api/chapters/1/diagrams/analyze' && typeof init?.body === 'string') {
          const parsed = JSON.parse(init.body) as { page?: number };
          if (parsed.page) analyzeCalls.push(parsed.page);
          return Promise.resolve(
            new Response(JSON.stringify([]), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        return baseFetch(input, init);
      }),
    );

    render(
      <RouterProvider
        router={createMemoryRouter(routes, { initialEntries: ['/learn/1/pages'] })}
      />,
    );
    expect(await screen.findByText(/qwen3-vl:2b/)).toBeVisible();

    await waitFor(() => {
      expect(observedPage2.length).toBeGreaterThan(0);
    });
    const lastObs = observedPage2.at(-1);
    if (!lastObs) return;
    act(() => {
      lastObs.cb(
        [{ isIntersecting: true, target: lastObs.el } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });

    await waitFor(() => {
      expect(analyzeCalls).toContain(2);
    });
  });

  it('17. Diagram failure is isolated and never breaks chapter loading', async () => {
    const baseFetch = fakeFetch();
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === '/api/chapters/1/diagrams') {
          return Promise.resolve(
            new Response(JSON.stringify({ detail: 'Diagram store error' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        return baseFetch(input, init);
      }),
    );

    render(
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/learn/1'] })} />,
    );
    expect(await screen.findByRole('heading', { level: 1, name: chapter.title })).toBeVisible();
    // Chapter content still loads cleanly despite diagram endpoint 500!
    expect(screen.getByText(/An electric current is a flow of charge/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Retry diagrams' })).toBeVisible();
  });
});
