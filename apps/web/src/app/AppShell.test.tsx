import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from './router';
import { expectNoAxeViolations } from '../test/axe';
import { useProfile } from '../stores/settings';
import { useToasts } from '../stores/toast';
import { fakeFetch } from '../test/fixtures';

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

describe('app shell', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch()));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('has a skip link, main landmark and labelled navigation', async () => {
    renderAt('/');
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute(
      'href',
      '#main',
    );
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(await screen.findByText('Demo mode')).toBeInTheDocument();
  });

  it('shows an error state with retry when the server is down and nothing is saved', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    renderAt('/learn/1');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('not been opened on this device yet');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('has no teacher area: /teacher is not a student page', () => {
    renderAt('/teacher');
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
  });

  it('falls back to chapters saved on this device when the server is down', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    renderAt('/learn');
    expect(await screen.findByText('No chapters saved on this device.')).toBeInTheDocument();
  });

  it('renders a not-found page for unknown addresses', () => {
    renderAt('/nowhere');
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
  });

  it('moves focus to the new page heading after navigation', async () => {
    const router = renderAt('/');
    await screen.findByText('Demo mode');
    await router.navigate('/profile');
    const heading = await screen.findByRole('heading', { level: 1, name: 'Profile' });
    await waitFor(() => {
      expect(heading).toHaveFocus();
    });
  });

  it('applies and persists display settings', async () => {
    renderAt('/profile');
    const main = screen.getByRole('main');
    const textSize = within(main).getByRole('group', { name: 'Text size' });
    await userEvent.click(within(textSize).getByRole('radio', { name: 'Extra large' }));
    await userEvent.click(within(main).getByRole('radio', { name: 'High' }));
    expect(document.documentElement.dataset.textSize).toBe('x-large');
    expect(document.documentElement.dataset.contrast).toBe('high');
    expect(localStorage.getItem('saha.profile')).toContain('"textSize":"x-large"');
  });

  it('turns on the dyslexia-friendly reading profile', async () => {
    renderAt('/profile');
    const main = screen.getByRole('main');
    const profile = within(main).getByRole('group', { name: 'Reading profile' });
    await userEvent.click(within(profile).getByRole('checkbox', { name: 'Dyslexia-friendly' }));
    expect(document.documentElement.dataset.dyslexia).toBe('true');
    expect(localStorage.getItem('saha.profile')).toContain('"dyslexia":true');
  });

  it('opens the profile sheet from the sidebar, applies pathways and returns focus', async () => {
    const user = userEvent.setup();
    renderAt('/');
    const opener = screen.getByRole('button', { name: /Your profile/ });
    await user.click(opener);
    const sheet = await screen.findByRole('dialog', { name: 'Your profile' });
    await user.click(within(sheet).getByRole('checkbox', { name: /Reading/ }));
    expect(useProfile.getState().pathways).toEqual(['reading']);
    expect(
      within(sheet).getByRole('region', { name: 'Preview of live captions' }),
    ).toBeInTheDocument();
    await user.click(within(sheet).getByRole('radio', { name: 'Off' }));
    expect(document.documentElement.dataset.motion).toBe('off');
    await user.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(sheet).not.toHaveAttribute('open');
    expect(opener).toHaveFocus();
    expect(useToasts.getState().toasts.map((t) => t.message)).toContain('Pathways updated.');
  });

  it('has no Settings button or teacher links in the student app', () => {
    renderAt('/');
    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
    expect(screen.queryByRole('link', { name: /teacher/i })).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Main' })).toHaveTextContent(
      /Classroom.*Self-Learning.*Pathways.*Progress/,
    );
  });
});

describe('accessibility (axe) on every route', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch()));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const pages: [string, string][] = [
    ['/', 'Learn your way, in class and after'],
    ['/about', 'Every student in the room can follow the lesson'],
    ['/accessibility', 'Accessibility and privacy'],
    ['/classroom', 'Join your class'],
    ['/learn', 'Self-Learning'],
    ['/pathways', 'Pathways'],
    ['/pathways/reading', 'Reading'],
    ['/profile', 'Profile'],
    ['/learn/1', 'Electric circuits'],
    ['/learn/1/quiz', 'Practice quiz'],
    [
      '/learn/1/diagram/parallel-circuit',
      'Circuit with a switch, a bulb and two resistors in parallel',
    ],
    ['/classroom/3', 'Electric circuits'],
    ['/nowhere', 'Page not found'],
  ];

  it.each(pages)('%s', async (path, heading) => {
    vi.stubGlobal(
      'WebSocket',
      class {
        close() {
          return undefined;
        }
      },
    );
    renderAt(path);
    await screen.findByRole('heading', { level: 1, name: heading });
    await screen.findByText('Demo mode');
    await expectNoAxeViolations();
  });
});
