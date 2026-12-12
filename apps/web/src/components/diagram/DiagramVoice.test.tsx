import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app/router';
import { useCitation } from '../../stores/citation';
import { useNetwork } from '../../stores/network';
import { expectNoAxeViolations } from '../../test/axe';
import { chapter, fakeFetch } from '../../test/fixtures';
import { sampleChunks } from '../../test/sampleChapter';

const TITLE = 'Circuit with a switch, a bulb and two resistors in parallel';

async function openDiagram() {
  const router = createMemoryRouter(routes, {
    initialEntries: ['/learn/1/diagram/parallel-circuit'],
  });
  render(<RouterProvider router={router} />);
  await screen.findByRole('heading', { level: 1, name: TITLE });
  return screen.getByRole('application', { name: TITLE });
}

const live = () =>
  screen
    .getAllByRole('status')
    .find((el) => el.getAttribute('aria-live') === 'polite' && el.closest('.diagram'));

describe('DiagramVoice', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(fakeFetch({ '/api/chapters/1': { ...chapter, chunks: sampleChunks } })),
    );
  });

  afterEach(() => {
    useCitation.getState().close({ restoreFocus: false });
    vi.unstubAllGlobals();
  });

  it('is labelled as simulated and explores the circuit by keyboard', async () => {
    const user = userEvent.setup();
    const canvas = await openDiagram();
    expect(screen.getByText('Simulated')).toBeInTheDocument();

    await user.click(canvas);
    expect(live()).toHaveTextContent(
      /^A cell, a switch and a bulb in series.*Cell\. At the middle left\./,
    );

    await user.keyboard('{ArrowUp}');
    expect(live()).toHaveTextContent(/^Switch\. At the top centre\./);
    await user.keyboard('{ArrowUp}');
    expect(live()).toHaveTextContent('No wire goes up from here.');

    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(live()).toHaveTextContent(
      /^Unverified label — please confirm with a teacher or peer\. Resistor R2/,
    );
    expect(screen.getByText(/Label not checked by a teacher/)).toBeInTheDocument();

    await user.keyboard('{Home}');
    expect(live()).toHaveTextContent(/^Cell\./);
    await expectNoAxeViolations();
  });

  it('gives pointer narration the same description as the keyboard, warning included', async () => {
    const canvas = await openDiagram();
    const spoken = [...canvas.querySelectorAll('[data-narration]')].map((g) =>
      g.getAttribute('data-narration'),
    );
    expect(spoken).toContainEqual(expect.stringMatching(/^Cell\. At the middle left\./));
    expect(spoken).toContainEqual(
      expect.stringMatching(
        /^Unverified label — please confirm with a teacher or peer\. Resistor R2/,
      ),
    );
  });

  it('gives details with a citation on Enter and leaves on Escape', async () => {
    const user = userEvent.setup();
    const canvas = await openDiagram();
    canvas.focus();
    await user.keyboard('{ArrowUp}{Enter}');
    expect(live()).toHaveTextContent(/A switch opens or closes the path\..*From page 1\./);
    expect(screen.getByRole('button', { name: 'Show source, p. 1' })).toBeInTheDocument();

    canvas.focus();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('heading', { level: 2, name: 'Explore the circuit' })).toHaveFocus();
  });

  it('switches to the high-contrast diagram and offers a text parts list', async () => {
    const user = userEvent.setup();
    await openDiagram();
    const options = screen.getByRole('group', { name: 'Diagram options' });
    await user.click(within(options).getByRole('button', { name: 'High-contrast diagram' }));
    expect(document.querySelector('.diagram')).toHaveClass('diagram--hc');
    const table = screen.getByRole('table', { name: 'Parts and their connections' });
    expect(
      within(table).getByRole('rowheader', { name: 'Resistor R2, 4 ohms' }),
    ).toBeInTheDocument();
    expect(within(table).getByText('No, not checked')).toBeInTheDocument();
  });

  it('works offline from the saved chapter', async () => {
    await openDiagram(); // online once, which saves the chapter on the device
    cleanup();
    useNetwork.getState().setDemo('offline');
    await openDiagram();
    expect(screen.getByText(/^Offline \(demo network switch\)\./)).toBeInTheDocument();
  });

  it('supports O overview, V verification info, and Ohm law verified vs pending connections', async () => {
    const ohmsDiagram = {
      id: 'ohms-law-circuit',
      title: "Ohm's Law circuit",
      page: 2,
      summary: 'A 6 V battery, resistor R1, voltmeter across R1, and an unverified ammeter.',
      domain: 'circuit' as const,
      origin: 'ocr-checked' as const,
      nodes: [
        {
          id: 'r1',
          kind: 'resistor' as const,
          label: 'Resistor R1, 10 Ω',
          label_short: 'R1 = 10 Ω',
          x: 50,
          y: 20,
          verified: true,
          page: 1,
          detail: 'Limits current flowing in the circuit.',
          confidence: 0.94,
          verification_state: 'teacher-verified' as const,
        },
        {
          id: 'battery',
          kind: 'battery' as const,
          label: 'Battery, 6 V',
          label_short: '6 V',
          x: 15,
          y: 50,
          verified: true,
          page: 1,
          detail: '6 V battery pushes current.',
          confidence: 0.96,
          verification_state: 'teacher-verified' as const,
        },
        {
          id: 'ammeter',
          kind: 'ammeter' as const,
          label: 'Ammeter (label: "A ?")',
          label_short: 'A ?',
          x: 85,
          y: 50,
          verified: false,
          page: 1,
          detail: 'Measures current in series.',
          ocr_text: 'A ?',
          confidence: 0.62,
          verification_state: 'ocr-checked' as const,
        },
      ],
      edges: [
        {
          id: 'e1',
          source: 'r1',
          target: 'battery',
          via: [],
          connection_type: 'series',
          verified: true,
        },
        {
          id: 'e2',
          source: 'r1',
          target: 'ammeter',
          via: [],
          connection_type: 'series',
          verified: false,
          confidence: 0.62,
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        fakeFetch({
          '/api/chapters/1': { ...chapter, chunks: sampleChunks },
          '/api/chapters/1/diagrams': {
            extractor: { kind: 'diagram', name: 'OCR + teacher check', simulated: false },
            diagrams: [ohmsDiagram],
          },
        }),
      ),
    );
    const user = userEvent.setup();
    const router = createMemoryRouter(routes, {
      initialEntries: ['/learn/1/diagram/ohms-law-circuit'],
    });
    render(<RouterProvider router={router} />);
    const canvas = await screen.findByRole('application', { name: "Ohm's Law circuit" });
    canvas.focus();

    expect(screen.getByText(/Verified connections:/)).toHaveTextContent('Battery, 6 V (series)');
    expect(screen.getByText(/Pending connections:/)).toHaveTextContent('Ammeter');

    await user.keyboard('o');
    expect(live()).toHaveTextContent(/Overview: Ohm's Law circuit/);

    await user.keyboard('v');
    expect(live()).toHaveTextContent(/Verified \(teacher-verified\)\. Confidence: 94%/);

    await user.keyboard('{ArrowRight}');
    expect(live()).toHaveTextContent(/Ammeter/);
    await user.keyboard('v');
    expect(live()).toHaveTextContent(/Unverified label — please confirm with a teacher or peer\./);
    await expectNoAxeViolations();
  });

  it('keeps lesson, tutor, and quiz usable when chapter diagrams return 500 and filters unverified cache', async () => {
    // 1. Seed a saved chapter with unverified R2 in IndexedDB first.
    await openDiagram();
    cleanup();

    // 2. Now /diagrams returns 500 while /api/chapters/1, /tutor, /quiz succeed.
    let diagramsShouldFail = true;
    const baseFetch = fakeFetch({ '/api/chapters/1': { ...chapter, chunks: sampleChunks } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (diagramsShouldFail && url.endsWith('/api/chapters/1/diagrams')) {
          return new Response(
            JSON.stringify({ detail: 'Could not load chapter diagrams from the local database.' }),
            { status: 500, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return baseFetch(url, init);
      }),
    );

    const user = userEvent.setup();
    const router = createMemoryRouter(routes, { initialEntries: ['/learn/1'] });
    render(<RouterProvider router={router} />);

    // Chapter page opens without the generic "Could not load this chapter." error.
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Electric circuits' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Could not load this chapter/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Chapter text' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Ask about this chapter' })).toBeInTheDocument();

    // Unverified diagram is NOT surfaced silently; DiagramsPanel shows clear error + Retry.
    expect(screen.getByText(/Diagrams could not be loaded right now/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Explore.*parallel/ })).not.toBeInTheDocument();
    await expectNoAxeViolations();

    // Recover server and click Retry diagrams -> DiagramVoice link appears!
    diagramsShouldFail = false;
    await user.click(screen.getByRole('button', { name: 'Retry diagrams' }));
    expect(await screen.findByRole('link', { name: /Explore.*parallel/ })).toBeInTheDocument();
  });
});
