import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Diagram } from '@saha/shared';
import { collectPageContext, performScrollAction } from './pageContext';
import { InteractiveDiagramStructure } from '../components/diagram/InteractiveDiagramStructure';

describe('collectPageContext and exact anchor scroll', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('assigns anchor ids, hrefs, and exact vertical scroll coordinates from top to bottom', () => {
    document.body.innerHTML = `
      <main id="main">
        <h1>Home</h1>
        <section><h2>Top Section</h2></section>
        <figure class="inline-diagram" aria-label="Ohm Law circuit"></figure>
        <button type="button">Upload document</button>
      </main>
      <footer>Footer links</footer>
    `;

    Object.defineProperty(document.documentElement, 'scrollHeight', {
      value: 3000,
      configurable: true,
    });
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });

    const diag = document.querySelector<HTMLElement>('.inline-diagram');
    const footer = document.querySelector<HTMLElement>('footer');
    const btn = document.querySelector<HTMLElement>('button');
    if (!diag || !footer || !btn) throw new Error('Expected test DOM elements');

    vi.spyOn(diag, 'getBoundingClientRect').mockReturnValue({
      top: 1500,
      bottom: 1800,
      left: 0,
      right: 500,
      width: 500,
      height: 300,
      x: 0,
      y: 1500,
      toJSON: () => ({}),
    });
    vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue({
      top: 2200,
      bottom: 2240,
      left: 0,
      right: 120,
      width: 120,
      height: 40,
      x: 0,
      y: 2200,
      toJSON: () => ({}),
    });
    vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue({
      top: 2900,
      bottom: 3000,
      left: 0,
      right: 800,
      width: 800,
      height: 100,
      x: 0,
      y: 2900,
      toJSON: () => ({}),
    });

    const scrollToSpy = vi.fn();
    vi.stubGlobal('scrollTo', scrollToSpy);

    const snapshot = collectPageContext('/learn/1');
    const ohmAnchor = snapshot.context.anchors?.find((a) => /Ohm Law/.test(a.label));
    expect(ohmAnchor).toBeDefined();
    expect(ohmAnchor?.href).toMatch(/^#/);
    expect(ohmAnchor?.y_pct).toBe(50);
    expect(ohmAnchor?.scroll_y).toBe(1500 - 84);

    // Jump straight to the element 1500px down (offset 84px below sticky header).
    performScrollAction({
      elementId: ohmAnchor?.id ?? null,
      anchorMap: snapshot.anchorMap,
      headingMap: snapshot.headingMap,
      controlMap: snapshot.controlMap,
      reducedMotion: false,
    });
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 1416, behavior: 'smooth' });

    // Jump cleanly to 50% halfway.
    performScrollAction({
      scrollPctTarget: 50,
      anchorMap: snapshot.anchorMap,
      headingMap: snapshot.headingMap,
      reducedMotion: true,
    });
    expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 1050, behavior: 'auto' });

    // Jump cleanly to bottom.
    performScrollAction({
      direction: 'bottom',
      anchorMap: snapshot.anchorMap,
      headingMap: snapshot.headingMap,
      reducedMotion: false,
    });
    expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 3000, behavior: 'smooth' });
  });
});

describe('InteractiveDiagramStructure', () => {
  it('renders interactive node and edge SVG elements with click selection', async () => {
    const user = userEvent.setup();
    const onSelectNode = vi.fn();
    const onSelectEdge = vi.fn();
    const diag: Diagram = {
      id: 'd-cloud',
      title: 'Series Loop',
      page: 1,
      summary: 'Loop circuit',
      model_id: 'online:Qwen/Qwen2.5-VL-7B-Instruct',
      nodes: [
        {
          id: 'bat',
          label: 'Battery 6V',
          label_short: '6V',
          kind: 'battery',
          x: 20,
          y: 50,
          detail: 'DC source',
          verified: true,
          page: 1,
        },
        {
          id: 'res',
          label: 'Resistor R1',
          label_short: 'R1',
          kind: 'resistor',
          x: 75,
          y: 50,
          detail: '10 ohm load',
          verified: true,
          page: 1,
        },
      ],
      edges: [
        {
          id: 'e1',
          source: 'bat',
          target: 'res',
          connection_type: 'wire',
          direction: 'forward',
          via: [],
          verified: true,
          verification_status: 'visually_verified',
          confidence: 0.9,
          description: 'Positive wire connects battery to resistor',
        },
      ],
    };

    render(
      <InteractiveDiagramStructure
        diagram={diag}
        selectedNodeId={null}
        selectedEdgeId={null}
        onSelectNode={onSelectNode}
        onSelectEdge={onSelectEdge}
      />,
    );

    expect(screen.getByText(/Open-Source Cloud \(Qwen\/Qwen2\.5-VL-7B-Instruct\)/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: /Diagram node: Battery 6V/ }));
    expect(onSelectNode).toHaveBeenCalledWith('bat');

    await user.click(
      screen.getByRole('button', { name: /Diagram link: Battery 6V to Resistor R1/ }),
    );
    expect(onSelectEdge).toHaveBeenCalledWith('e1');
  });
});
