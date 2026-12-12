import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudDiagramHealth, Diagram, PageLayout } from '@saha/shared';
import { routes } from '../../app/router';
import { defaultProfile, useSettings } from '../../stores/settings';
import { useUi } from '../../stores/ui';
import { expectNoAxeViolations } from '../../test/axe';
import { fakeFetch } from '../../test/fixtures';

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

const readyHealth: CloudDiagramHealth = {
  status: 'ready',
  ready: true,
  provider: 'OpenRouter',
  model_id: 'nvidia/nemotron-3.5-super-vl:free',
  model_name: 'Nemotron 3.5 Super VL (free)',
  model_license: 'OpenMDW-1.1',
  usage_note: 'Free tier, rate limited',
  message: 'Ready',
  rate_limit_remaining: '18',
};

const sampleDiagram: Diagram = {
  id: 'd-cloud-1',
  title: 'Circuit diagram',
  page: 1,
  summary: 'Series circuit powered by a 6 V battery.',
  origin: 'local-vision',
  status: 'complete',
  source_type: 'pdf',
  model_id: 'qwen3-vl:2b',
  explanation: {
    purpose: 'Shows how a 6 V battery supplies current through resistor R1.',
    how_it_works: 'Current leaves the battery positive terminal and passes through R1.',
    working_steps: ['Battery supplies 6 V potential.', 'Resistor R1 limits current.'],
    important_observations: ['R1 is labeled 10 Ohm.'],
    narrative: 'Series circuit diagram.',
    uncertainties: ['Switch contact resistance is not labeled.'],
    missing_info: [],
  },
  nodes: [
    {
      id: 'n1',
      kind: 'battery',
      label: 'Battery 6 V',
      label_short: '6 V',
      x: 20,
      y: 50,
      verified: true,
      page: 1,
      detail: '6 V power source',
    },
  ],
  edges: [],
  uncertainties: ['Switch contact resistance is not labeled.'],
};

const samplePages: PageLayout[] = [
  {
    number: 1,
    width: 600,
    height: 800,
    kind: 'docx',
    section_label: 'Section 1: Series Circuits',
    paragraphs: ['Current flows through the closed loop.'],
    diagrams: [sampleDiagram],
    regions: [],
  },
];

describe('Sidebar Profile Cloud Diagram Mode & M3 Showcase', () => {
  beforeEach(() => {
    localStorage.clear();
    useSettings.setState({ ...defaultProfile, onboarded: true, uiStyle: 'm3' });
  });

  afterEach(() => {
    useUi.setState({ profileSheetOpen: false });
    useSettings.setState({ ...defaultProfile });
    document.documentElement.removeAttribute('style');
    delete document.documentElement.dataset.uiStyle;
    vi.unstubAllGlobals();
  });

  it('defaults to Local analysis in Sidebar Profile, enforces first-time consent, and never leaks secrets', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn(fakeFetch({ '/api/diagrams/cloud-health': readyHealth })));

    renderAt('/');
    await user.click(screen.getByRole('button', { name: /Your profile/i }));

    const sheet = await screen.findByRole('dialog');
    const aiRegion = within(sheet).getByRole('region', { name: 'AI Analysis' });
    expect(within(aiRegion).getByRole('button', { name: 'Local analysis' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(aiRegion).getByText(/Nemotron 3.5 Super VL \(free\)/i)).toBeInTheDocument();
    expect(within(aiRegion).getByText(/OpenMDW-1.1/)).toBeInTheDocument();
    expect(within(aiRegion).getByText(/Free tier, rate limited/i)).toBeInTheDocument();

    // Selecting Cloud analysis prompts explicit first-time Consent dialog.
    await user.click(within(aiRegion).getByRole('button', { name: 'Cloud analysis' }));
    const consentDialog = await screen.findByRole('dialog', {
      name: /Enable free Cloud Diagram Analysis/i,
    });
    expect(
      within(consentDialog).getByText(/original PDF or DOCX is not uploaded in full/i),
    ).toBeInTheDocument();

    // Canceling remains strictly in Local mode and restores the profile sheet focusability.
    await user.click(
      within(consentDialog).getByRole('button', { name: /Cancel and remain in local mode/i }),
    );
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: /Enable free Cloud Diagram Analysis/i }),
      ).not.toBeInTheDocument();
    });
    expect(useSettings.getState().diagramAnalysisMode).toBe('local');
    expect(useSettings.getState().diagramCloudConsent).toBe(false);

    // Accepting enables Cloud mode, persists consent, and allows revoking consent.
    const cloudBtnAgain = await within(sheet).findByRole('button', { name: 'Cloud analysis' });
    await user.click(cloudBtnAgain);
    const secondDialog = await screen.findByRole('dialog', {
      name: /Enable free Cloud Diagram Analysis/i,
    });
    await user.click(
      within(secondDialog).getByRole('button', { name: /Continue and enable cloud analysis/i }),
    );
    expect(useSettings.getState().diagramAnalysisMode).toBe('cloud');
    expect(useSettings.getState().diagramCloudConsent).toBe(true);

    // Ensure zero API keys exist in localStorage.
    expect(localStorage.getItem('saha.profile') || '').not.toMatch(/sk-or-|OPENROUTER_API_KEY/);

    // Revoking returns cleanly to Local mode.
    await user.click(within(aiRegion).getByRole('button', { name: /Revoke cloud consent/i }));
    expect(useSettings.getState().diagramAnalysisMode).toBe('local');
    expect(useSettings.getState().diagramCloudConsent).toBe(false);
  });

  it('shows honest not_configured admin guidance when OPENROUTER_API_KEY is missing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        fakeFetch({
          '/api/diagrams/cloud-health': {
            ...readyHealth,
            status: 'not_configured',
            ready: false,
            message: 'Cloud diagram provider is not configured on the school server.',
            admin_instructions: 'Administrator setup: set OPENROUTER_API_KEY in apps/server/.env.',
          },
        }),
      ),
    );

    renderAt('/profile');
    const aiRegion = screen.getByRole('region', { name: 'AI Analysis' });
    await waitFor(() => {
      expect(within(aiRegion).getByText(/Not configured/i)).toBeInTheDocument();
    });
    expect(
      within(aiRegion).getByText(/Administrator setup: set OPENROUTER_API_KEY/i),
    ).toBeInTheDocument();
  });

  it('requires intentional Analyze with Cloud AI click in PagesView and supports grounded diagram Q&A', async () => {
    const user = userEvent.setup();
    useSettings.setState({
      ...defaultProfile,
      onboarded: true,
      uiStyle: 'm3',
      diagramAnalysisMode: 'cloud',
      diagramCloudConsent: true,
      diagramCloudAutoAnalyze: false,
    });

    const analyzedUrls: {
      url: string;
      headers?: HeadersInit | undefined;
      body?: string | undefined;
    }[] = [];
    const baseFetch = fakeFetch({
      '/api/chapters/1/pages': samplePages,
      '/api/chapters/1/diagrams': {
        extractor: { kind: 'diagram', name: 'Local PyMuPDF + OpenCV', simulated: false },
        diagrams: [sampleDiagram],
      },
      '/api/diagrams/health': {
        runtime_available: true,
        runtime_name: 'ollama',
        model_name: 'qwen3-vl:2b',
        model_available: true,
        ocr_available: true,
        ocr_engine: 'tesseract',
        device: 'cpu',
        queued_jobs: 0,
        running_jobs: 0,
        pipeline_version: '1',
      },
      '/api/diagrams/cloud-health': readyHealth,
      '/api/chapters/1/diagrams/jobs': [],
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === '/api/chapters/1/diagrams/analyze') {
          analyzedUrls.push({
            url,
            headers: init?.headers,
            body: typeof init?.body === 'string' ? init.body : undefined,
          });
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/chapters/1/diagrams/d-cloud-1/ask') {
          return new Response(
            JSON.stringify({
              answer: 'Resistor R1 (10 Ohm) limits current flowing from the 6 V battery.',
              uncertainties: ['Switch position not labeled.'],
              model_id: 'openrouter:nvidia/nemotron-3.5-super-vl:free',
              origin: 'cloud-free',
              rate_limit_remaining: '16',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return baseFetch(input, init);
      }),
    );

    renderAt('/learn/1/pages');

    const askInput = await screen.findByLabelText(/Ask a question about this diagram/i);
    // Structured explanation blocks rendered.
    expect(screen.getByText('Simple overview')).toBeInTheDocument();
    expect(screen.getByText('How it works')).toBeInTheDocument();
    expect(screen.getByText(/Battery supplies 6 V potential/i)).toBeInTheDocument();

    // Auto-scroll analysis must NOT send use_cloud=true when diagramCloudAutoAnalyze is false.
    for (const call of analyzedUrls) {
      if (call.body) {
        const parsed = JSON.parse(call.body) as { use_cloud?: boolean };
        expect(parsed.use_cloud).toBe(false);
      }
    }

    // Explicit click sends use_cloud=true with X-Cloud-Diagram-Consent: granted.
    await user.click(screen.getByRole('button', { name: 'Analyze with Cloud AI' }));
    await waitFor(() => {
      const cloudCall = analyzedUrls.find((c) => {
        if (!c.body) return false;
        const parsed = JSON.parse(c.body) as { use_cloud?: boolean };
        return parsed.use_cloud === true;
      });
      expect(cloudCall).toBeDefined();
      const consentVal = new Headers(cloudCall?.headers).get('X-Cloud-Diagram-Consent');
      expect(consentVal).toBe('granted');
    });

    // Follow-up diagram Q&A sends query and shows grounded answer.
    await user.type(askInput, 'What does R1 do?');
    await user.click(screen.getByRole('button', { name: 'Ask diagram' }));
    const answerBox = await screen.findByRole('region', { name: 'Diagram question answer' });
    expect(
      within(answerBox).getByText(/Resistor R1 \(10 Ohm\) limits current/i),
    ).toBeInTheDocument();
  });

  it('renders complete Material 3 UI Component Showcase cleanly without accessibility violations', async () => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch()));
    renderAt('/ui-showcase');

    expect(screen.getByRole('heading', { name: 'Material Design 3 Showcase' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Indeterminate' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Discrete comfort level' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Diagram inference engine' })).toBeInTheDocument();

    await expectNoAxeViolations(screen.getByRole('main'));
  });
});
