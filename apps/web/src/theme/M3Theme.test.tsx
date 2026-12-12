import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../app/router';
import { defaultProfile, useSettings } from '../stores/settings';
import { expectNoAxeViolations } from '../test/axe';
import { fakeFetch } from '../test/fixtures';

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

describe('Material Design 3 application-wide theme', () => {
  beforeEach(() => {
    localStorage.clear();
    useSettings.setState({ ...defaultProfile, onboarded: true });
    vi.stubGlobal('fetch', vi.fn(fakeFetch()));
  });

  afterEach(() => {
    useSettings.setState({ ...defaultProfile });
    document.documentElement.removeAttribute('style');
    delete document.documentElement.dataset.uiStyle;
    delete document.documentElement.dataset.m3Palette;
    vi.unstubAllGlobals();
  });

  it('toggles Material 3 ON/OFF from Settings -> Appearance -> Interface style, applies HCT tokens, and restores original theme cleanly', async () => {
    const user = userEvent.setup();
    renderAt('/profile');

    const appearance = screen.getByRole('region', { name: 'Appearance' });
    const m3Switch = within(appearance).getByRole('switch', { name: /Use Material Design 3/i });
    expect(m3Switch).not.toBeChecked();
    expect(document.documentElement.dataset.uiStyle).toBe('classic');
    expect(document.documentElement.style.getPropertyValue('--md-sys-color-primary')).toBe('');

    // Enable Material Design 3 immediately without reload.
    await user.click(m3Switch);
    expect(m3Switch).toBeChecked();
    expect(document.documentElement.dataset.uiStyle).toBe('m3');
    const primaryBrand = document.documentElement.style.getPropertyValue('--md-sys-color-primary');
    expect(primaryBrand).toMatch(/^#[0-9a-f]{6}$/i);
    expect(
      document.documentElement.style.getPropertyValue('--md-sys-color-surface-container-low'),
    ).toMatch(/^#[0-9a-f]{6}$/i);
    expect(localStorage.getItem('saha.profile')).toContain('"uiStyle":"m3"');

    // Switch palette to Deep Indigo and verify live tonal scheme update.
    await user.click(within(appearance).getByRole('button', { name: /Deep Indigo accent/i }));
    const primaryIndigo = document.documentElement.style.getPropertyValue('--md-sys-color-primary');
    expect(primaryIndigo).toMatch(/^#[0-9a-f]{6}$/i);
    expect(primaryIndigo).not.toBe(primaryBrand);

    // Switch colour scheme between Light, Dark, and System default.
    await user.click(within(appearance).getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    const darkSurface = document.documentElement.style.getPropertyValue('--md-sys-color-surface');
    await user.click(within(appearance).getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.getPropertyValue('--md-sys-color-surface')).not.toBe(
      darkSurface,
    );
    await user.click(within(appearance).getByRole('radio', { name: 'System default' }));

    // Toggle back OFF -> restores original Subtle Paper appearance and clears --md-sys tokens.
    await user.click(m3Switch);
    expect(document.documentElement.dataset.uiStyle).toBe('classic');
    expect(document.documentElement.style.getPropertyValue('--md-sys-color-primary')).toBe('');
  });

  it('preserves existing profile data, supports cross-tab storage sync, and works offline', async () => {
    useSettings.setState({
      ...defaultProfile,
      onboarded: true,
      pathways: ['focus', 'reading'],
      textLevel: 4,
    });
    renderAt('/profile');

    const stored = JSON.parse(localStorage.getItem('saha.profile') || '{}') as {
      state: Record<string, unknown>;
    };
    expect(stored.state.pathways).toEqual(['focus', 'reading']);

    // Simulate another browser tab enabling M3 Neutral + Dark scheme via StorageEvent.
    const nextState = {
      ...stored,
      state: {
        ...stored.state,
        uiStyle: 'm3',
        m3Palette: 'neutral',
        theme: 'dark',
      },
    };
    const nextRaw = JSON.stringify(nextState);
    localStorage.setItem('saha.profile', nextRaw);
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'saha.profile',
          newValue: nextRaw,
          storageArea: localStorage,
        }),
      );
    });

    await waitFor(() => {
      expect(document.documentElement.dataset.uiStyle).toBe('m3');
      expect(document.documentElement.dataset.m3Palette).toBe('neutral');
      expect(document.documentElement.dataset.theme).toBe('dark');
    });

    // Existing learner pathways are preserved intact and preference persists even when offline.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Offline'))),
    );
    expect(useSettings.getState().pathways).toEqual(['focus', 'reading']);
    expect(useSettings.getState().uiStyle).toBe('m3');
  });

  it('keeps accessibility controls functional and passes axe checks when Material 3 is active', async () => {
    const user = userEvent.setup();
    useSettings.setState({
      ...defaultProfile,
      onboarded: true,
      uiStyle: 'm3',
      m3Palette: 'brand',
    });
    renderAt('/profile');

    const main = screen.getByRole('main');
    const textSizeGroup = within(main).getByRole('group', { name: 'Text size' });
    await user.click(within(textSizeGroup).getByRole('radio', { name: 'Extra large' }));
    await user.click(within(main).getByRole('radio', { name: 'High' }));
    await user.click(screen.getByRole('button', { name: /Read on hover/i }));

    expect(document.documentElement.dataset.uiStyle).toBe('m3');
    expect(document.documentElement.dataset.textSize).toBe('x-large');
    expect(document.documentElement.dataset.contrast).toBe('high');

    await expectNoAxeViolations(main);
  });
});
