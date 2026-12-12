import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app/router';
import { expectNoAxeViolations } from '../../test/axe';
import { fakeFetch } from '../../test/fixtures';

describe('landing page', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch()));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('plays a labelled caption demo that can be paused, with the script as text', async () => {
    const user = userEvent.setup();
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/about'] })} />);
    const hero = await screen.findByRole('region', { name: 'Live caption demo' });
    expect(hero).toHaveTextContent(/Demo A scripted lecture, captioned in this browser/);
    const pause = screen.getByRole('button', { name: 'Pause' });
    await user.click(pause);
    expect(pause).toHaveAccessibleName('Play');
    expect(screen.getByText('Read the whole script')).toBeInTheDocument();
  });

  it('cuts only the cloud link when the internet goes down', async () => {
    const user = userEvent.setup();
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/about'] })} />);
    const toggle = await screen.findByRole('button', { name: 'Internet down' });
    expect(document.querySelectorAll('.arch__packet')).toHaveLength(5);
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Internet cut\. Captions, lessons/)).toBeInTheDocument();
    expect(document.querySelectorAll('.arch__packet')).toHaveLength(4);
    expect(document.querySelector('.arch__packet--cloud')).toBeNull();
    expect(screen.getByRole('table', { name: /Status of each feature/ })).toBeInTheDocument();
    await expectNoAxeViolations();
  });
});
