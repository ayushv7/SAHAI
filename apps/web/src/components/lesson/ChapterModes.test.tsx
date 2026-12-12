import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app/router';
import { useSettings } from '../../stores/settings';
import { expectNoAxeViolations } from '../../test/axe';
import { fakeFetch } from '../../test/fixtures';

class FakeUtterance {
  text: string;
  rate = 1;
  voice: unknown = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

const spoken: string[] = [];
const synth = {
  speak: vi.fn((u: FakeUtterance) => spoken.push(u.text)),
  cancel: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  getVoices: () => [],
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
};

async function openChapter() {
  const router = createMemoryRouter(routes, { initialEntries: ['/learn/1'] });
  render(<RouterProvider router={router} />);
  await screen.findByRole('heading', { level: 1, name: 'Electric circuits' });
}

describe('chapter lesson modes', () => {
  beforeEach(() => {
    spoken.length = 0;
    vi.stubGlobal('fetch', vi.fn(fakeFetch()));
    vi.stubGlobal('speechSynthesis', synth);
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    useSettings.getState().reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('listen view puts the chapter text first and reads sections aloud in order', async () => {
    const user = userEvent.setup();
    await openChapter();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.slice(0, 2)).toEqual(['Chapter text', 'Class transcripts']);

    await user.click(screen.getByRole('button', { name: 'Turn on read aloud' }));
    const player = screen.getByRole('group', { name: 'Read aloud' });
    await user.click(within(player).getByRole('button', { name: 'Play' }));
    expect(spoken).toEqual(['An electric current is a flow of charge.']);
    expect(within(player).getByText('Section 1 of 4')).toBeInTheDocument();
    expect(document.getElementById('passage-10')).toHaveAttribute('data-reading', 'true');

    await user.click(within(player).getByRole('button', { name: 'Next' }));
    expect(spoken.at(-1)).toBe('A switch opens or closes the circuit.');
    await user.click(within(player).getByRole('button', { name: 'Pause' }));
    expect(synth.pause).toHaveBeenCalled();
    await expectNoAxeViolations();
  });

  it('never drops keyboard focus when player controls change', async () => {
    const user = userEvent.setup();
    await openChapter();
    await user.click(screen.getByRole('button', { name: 'Turn on read aloud' }));
    const play = screen.getByRole('button', { name: 'Play' });
    expect(play).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(play).toHaveAccessibleName('Pause');
    expect(play).toHaveFocus();

    const stop = screen.getByRole('button', { name: 'Stop' });
    await user.click(stop);
    expect(stop).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Play' })).toHaveFocus();
    expect(synth.cancel).toHaveBeenCalled();
  });

  it('captions view puts transcripts first, large, and searchable; the choice persists', async () => {
    const user = userEvent.setup();
    await openChapter();
    await user.click(screen.getByRole('radio', { name: 'Captions and transcripts' }));

    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.slice(0, 2)).toEqual(['Class transcripts', 'Chapter text']);
    expect(screen.getByText('2 lines in total.')).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'Search transcripts' }), 'ohm');
    expect(screen.getByText('1 of 2 lines match.')).toBeInTheDocument();
    expect(screen.getByText('Ohm', { selector: 'mark' })).toBeInTheDocument();
    expect(localStorage.getItem('saha.profile')).toContain('"lessonMode":"captions"');
    await expectNoAxeViolations();
  });

  it('ConceptFlow provides reading ruler, spacing, pronunciation, explanations, and checkpoint', async () => {
    const user = userEvent.setup();
    await openChapter();
    await user.click(screen.getByRole('radio', { name: 'ConceptFlow' }));

    const rulerBtn = screen.getByRole('button', { name: 'Reading ruler' });
    await user.click(rulerBtn);
    expect(rulerBtn).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelector('.concept-flow--ruler')).toBeInTheDocument();

    const spacingBtn = screen.getByRole('button', { name: 'Wide spacing' });
    await user.click(spacingBtn);
    expect(spacingBtn).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.dataset.spacing).toBe('wide');

    await user.click(screen.getByRole('button', { name: 'Pronounce slowly' }));
    expect(spoken.length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Step by step' }));
    expect(await screen.findByText(/Break this idea down:/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Checkpoint' }));
    expect(screen.getByRole('region', { name: 'Comprehension checkpoint' })).toBeInTheDocument();
    await expectNoAxeViolations();
  });
});
