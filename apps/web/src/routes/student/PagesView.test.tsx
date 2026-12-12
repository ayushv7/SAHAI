import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PageLayout } from '@saha/shared';
import { routes } from '../../app/router';
import { expectNoAxeViolations } from '../../test/axe';
import { chapter, fakeFetch } from '../../test/fixtures';

const pages: PageLayout[] = [
  {
    number: 1,
    width: 600,
    height: 800,
    regions: [
      {
        kind: 'sentence',
        x0: 0.1,
        y0: 0.1,
        x1: 0.9,
        y1: 0.12,
        text: 'Resistor R1 limits the current.',
      },
      {
        kind: 'diagram',
        x0: 0.2,
        y0: 0.4,
        x1: 0.8,
        y1: 0.7,
        text: 'Diagram: Ohm law circuit. Connections: Battery to Resistor R1.',
      },
    ],
  },
];

describe('Pages as printed', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the page image with hover regions and the same text for screen readers', async () => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch({ '/api/chapters/1/pages': pages })));
    const { container } = render(
      <RouterProvider
        router={createMemoryRouter(routes, { initialEntries: ['/learn/1/pages'] })}
      />,
    );
    expect(await screen.findByRole('heading', { level: 1, name: chapter.title })).toBeVisible();
    const regions = [...container.querySelectorAll('[data-narration]')].map((el) =>
      el.getAttribute('data-narration'),
    );
    expect(regions).toContain('Resistor R1 limits the current.');
    expect(container.querySelector('[data-diagram]')).not.toBeNull();
    expect(container.querySelector('img[src="/api/chapters/1/pages/1.png"]')).not.toBeNull();
    expect(
      screen.getByText('Diagram: Ohm law circuit. Connections: Battery to Resistor R1.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Read on hover' })).toBeInTheDocument();
    await expectNoAxeViolations();
  });
});
