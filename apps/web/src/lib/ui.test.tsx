import { render, screen, waitFor, within } from '@testing-library/react';
import { CountUp } from '@saha/ui/CountUp';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { relativePointer } from '@saha/ui/pointer';
import { resolveTheme } from '@saha/ui/theme';
import { routes } from '../app/router';
import { useProfile } from '../stores/settings';
import { fakeFetch } from '../test/fixtures';

describe('theme', () => {
  it('follows the device on System and the learner otherwise', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});

describe('CountUp', () => {
  it('counts up to its value at Full and shows it at once otherwise', async () => {
    const full = render(<CountUp value={7} level="full" />);
    const shown = () => full.container.querySelector('[aria-hidden="true"]')?.textContent;
    expect(shown()).toBe('0');
    await waitFor(() => {
      expect(shown()).toBe('7');
    });
    full.unmount();
    const off = render(<CountUp value={7} level="off" />);
    expect(off.container.querySelector('[aria-hidden="true"]')?.textContent).toBe('7');
  });
});

describe('pointer effects', () => {
  it('maps the pointer to −1…1 within an element, clamped', () => {
    const rect = { left: 100, top: 100, width: 200, height: 100 };
    expect(relativePointer(rect, 200, 150)).toEqual([0, 0]);
    expect(relativePointer(rect, 100, 100)).toEqual([-1, -1]);
    expect(relativePointer(rect, 400, 300)).toEqual([1, 1]);
  });
});

describe('dark mode in the student app', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch()));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('applies the theme chosen in the profile sheet and remembers it', async () => {
    const user = userEvent.setup();
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/'] })} />);
    await user.click(screen.getByRole('button', { name: /Your profile/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Your profile' });
    const theme = within(sheet).getByRole('group', { name: 'Theme' });
    await user.click(within(theme).getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(useProfile.getState().theme).toBe('dark');
    expect(localStorage.getItem('saha.profile')).toContain('"theme":"dark"');
  });
});
