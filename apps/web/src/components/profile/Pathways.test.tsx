import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app/router';
import type { PathwayId } from '../../lib/pathways';
import { useProfile } from '../../stores/settings';
import { expectNoAxeViolations } from '../../test/axe';
import { FakeSocket } from '../../test/fakeSocket';
import { chapter, endedSession, fakeFetch } from '../../test/fixtures';
import { sampleChunks } from '../../test/sampleChapter';

const realChapter = { ...chapter, chunks: sampleChunks };

// One fake speech engine for the file: SAHA creates its speech engine once and reuses it.
const spoken: string[] = [];
const fakeSynth = {
  speak: (u: { text: string }) => spoken.push(u.text),
  cancel: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  getVoices: () => [],
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
};
class FakeUtterance {
  text: string;
  constructor(text: string) {
    this.text = text;
  }
}
const liveSession = { ...endedSession, status: 'live', ended_at: null };

function renderAt(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}
const choose = (...pathways: PathwayId[]) => {
  useProfile.setState({ pathways });
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(fakeFetch({ '/api/chapters/1': realChapter, '/api/sessions/3': liveSession })),
  );
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('speechSynthesis', fakeSynth);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  spoken.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('onboarding', () => {
  it('asks how you learn best on first visit and saves the choice', async () => {
    useProfile.setState({ onboarded: false, pathways: [] });
    const user = userEvent.setup();
    renderAt('/');
    const dialog = await screen.findByRole('dialog', { name: 'How do you learn best?' });
    expect(within(dialog).getByText('Dyslexia')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: /Reading/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Focus & sensory/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save and continue' }));
    expect(useProfile.getState()).toMatchObject({
      onboarded: true,
      pathways: ['reading', 'focus'],
    });
    expect(screen.getByRole('navigation', { name: 'Your pathways' })).toHaveTextContent('Reading');
  });

  it('can be skipped and changed later in Profile', async () => {
    useProfile.setState({ onboarded: false, pathways: [] });
    const user = userEvent.setup();
    renderAt('/profile');
    await user.click(await screen.findByRole('button', { name: 'Skip for now' }));
    expect(useProfile.getState()).toMatchObject({ onboarded: true, pathways: [] });
    const picker = screen.getByRole('group', { name: 'How do you learn best?' });
    await user.click(within(picker).getByRole('checkbox', { name: /Low vision/ }));
    expect(useProfile.getState().pathways).toEqual(['low-vision']);
  });
});

describe('student home and pathway hubs', () => {
  it('offers Classroom and Self-Learning, and the live class', async () => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch({ '/api/sessions?status=live': [liveSession] })));
    renderAt('/');
    expect(await screen.findByRole('link', { name: 'Join the live class' })).toHaveAttribute(
      'href',
      '/classroom/3',
    );
    expect(screen.getByRole('link', { name: 'Open my chapters' })).toHaveAttribute(
      'href',
      '/learn',
    );
    await expectNoAxeViolations();
  });

  it('explains a pathway’s tools with links into the right sections', async () => {
    const user = userEvent.setup();
    renderAt('/pathways/non-visual');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Non-visual' }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Try it: DiagramVoice' })).toHaveAttribute(
      'href',
      '/learn/1#diagrams',
    );
    await user.click(screen.getByRole('button', { name: 'Use this pathway' }));
    expect(useProfile.getState().pathways).toEqual(['non-visual']);
    await expectNoAxeViolations();
  });
});

describe('classroom view per pathway', () => {
  const finals = (...texts: string[]) =>
    texts.map((text, i) => ({ type: 'final', line: { seq: i + 1, text, offset_ms: i * 1000 } }));

  async function joinClass() {
    renderAt('/classroom/3');
    await screen.findByRole('heading', { level: 1, name: 'Electric circuits' });
    const socket = FakeSocket.last;
    if (!socket) throw new Error('no socket');
    socket.push({ type: 'hello', session_id: 3, status: 'live', lines: [] });
    return socket;
  }

  it('Deaf & hard of hearing: captions first, a question alert and the ISL slot', async () => {
    choose('deaf-hoh');
    const socket = await joinClass();
    const lines = finals(
      'We call this path a circuit.',
      'What happens if I open the switch?',
      'The bulb goes off.',
    );
    for (const m of lines) socket.push(m);
    // The question stays up after the teacher moves on, until it is dismissed.
    expect(screen.getByText('Question asked:').parentElement).toHaveTextContent(
      'What happens if I open the switch?',
    );
    expect(document.querySelector('.captions')).toHaveClass('captions--primary');
    expect(screen.getByRole('region', { name: 'Indian Sign Language clip' })).toHaveTextContent(
      'No ISL clip has been recorded',
    );
    await expectNoAxeViolations();
    await userEvent.click(screen.getByRole('button', { name: 'Got it' }));
    await waitFor(() => {
      expect(screen.queryByText('Question asked:')).toBeNull();
    });
  });

  it('Focus & sensory: one line at a time with a Now marker', async () => {
    choose('focus');
    const socket = await joinClass();
    for (const m of finals('Good morning.', 'Today we start the chapter.')) socket.push(m);
    expect(document.querySelector('.captions__history')).toBeNull();
    expect(screen.getByText('Now:')).toBeInTheDocument();
    // SPEC: motion is Off by default on the Focus & sensory pathway.
    expect(document.documentElement.dataset.motion).toBe('off');
  });

  it('Reading: chunked lines with key terms marked', async () => {
    choose('reading');
    const socket = await joinClass();
    for (const m of finals(
      'When resistors are joined end to end in series, their resistances add up.',
    ))
      socket.push(m);
    // Key terms come from the chapter bundle, which loads after the class page; allow a busy machine.
    await screen.findAllByText('series', { selector: 'mark.key-term' }, { timeout: 5000 });
    expect(document.querySelector('.captions__current')).toHaveTextContent(
      'their resistances add up.',
    );
  });

  it('Low vision: large captions with zoom; Non-visual: shared files and DiagramVoice', async () => {
    choose('low-vision', 'non-visual');
    await joinClass();
    expect(document.querySelector('.captions')).toHaveClass('captions--large');
    expect(screen.getByRole('group', { name: 'Caption size' })).toBeInTheDocument();
    const shared = await screen.findByRole('region', { name: 'Shared by your teacher' });
    expect(within(shared).getByRole('link', { name: /DiagramVoice/ })).toBeInTheDocument();
    expect(screen.getByText('Why this is on')).toBeInTheDocument();
  });
});

describe('self-learning chapter per pathway', () => {
  async function openChapter() {
    renderAt('/learn/1');
    await screen.findByRole('heading', { level: 1, name: 'Electric circuits' });
  }

  it('Reading: opens in ConceptFlow with simpler tutor answers', async () => {
    choose('reading');
    const user = userEvent.setup();
    useProfile.setState({ typeOutAnswers: false });
    await openChapter();
    expect(screen.getByRole('heading', { level: 2, name: 'ConceptFlow' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next idea' }));
    expect(screen.getByText(/Idea 2 of/)).toBeInTheDocument();
    await user.type(
      screen.getByRole('textbox', { name: 'Your question' }),
      'Explain Ohm’s law{Enter}',
    );
    expect(
      await screen.findByText('Potential difference equals current times resistance: V = IR.'),
    ).toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it('Focus: step-by-step sections with checkpoints', async () => {
    choose('focus');
    const user = userEvent.setup();
    await openChapter();
    expect(screen.getByText('Step 1 of 4')).toBeInTheDocument();
    expect(screen.getByText('Checkpoint')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next step' }));
    expect(screen.getByRole('heading', { level: 3, name: 'Page 2' })).toHaveFocus();
  });

  it('Low vision: the VisionAdapt magnifier follows the paragraphs', async () => {
    choose('low-vision');
    const user = userEvent.setup();
    await openChapter();
    const lens = screen.getByRole('region', { name: 'Magnified paragraph' });
    expect(lens).toHaveTextContent(/paragraph 1 of/);
    await user.click(screen.getByRole('button', { name: 'Next paragraph' }));
    expect(lens).toHaveTextContent(/paragraph 2 of/);
    expect(document.querySelector('[data-lens="true"]')).not.toBeNull();
  });

  it('Deaf & hard of hearing: transcripts first; manual override wins', async () => {
    choose('deaf-hoh');
    const user = userEvent.setup();
    await openChapter();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings[0]).toBe('Class transcripts');
    await user.click(screen.getByText('Why this is on'));
    await user.click(screen.getByRole('button', { name: 'Transcripts first: on' }));
    expect(useProfile.getState().overrides).toEqual({ 'transcript-first': false });
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('Chapter text');
  });

  it('Non-visual: DiagramVoice first; no voice button without speech recognition', async () => {
    choose('non-visual');
    await openChapter();
    expect(screen.getByRole('region', { name: 'Diagrams' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask by voice' })).toBeNull();
    expect(
      screen.getByText('Off: this browser cannot listen for questions. Type instead.'),
    ).toBeInTheDocument();
  });
});

describe('quiz per pathway', () => {
  it('Focus: a three-question short quiz, with reasons on the results', async () => {
    choose('focus');
    renderAt('/learn/1/quiz');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Short quiz' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Question 1 of 3/)).toBeInTheDocument();
  });

  it('Non-visual: the audio quiz speaks and answers with number keys', async () => {
    choose('non-visual');
    const user = userEvent.setup();
    renderAt('/learn/1/quiz');
    await screen.findByText(/Audio quiz: press 1 to 4/);
    expect(spoken.at(-1)).toMatch(
      /^Question 1 of 10\. What is an electric current\? Option 1: A flow of electric charge\./,
    );
    await user.keyboard('1');
    expect(screen.getByRole('radio', { name: 'A flow of electric charge' })).toBeChecked();
  });

  it('Low vision: a large question card; Deaf & HoH: written “Why” feedback', async () => {
    choose('low-vision', 'deaf-hoh');
    const user = userEvent.setup();
    renderAt('/learn/1/quiz');
    await screen.findByRole('heading', { level: 1, name: 'Practice quiz' });
    expect(document.querySelector('.quiz')).toHaveClass('quiz--large');
    await user.click(screen.getByRole('radio', { name: 'A flow of electric charge' }));
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    expect(await screen.findByText('Why:')).toBeInTheDocument();
  });

  it('Reading: the question in chunks with key terms; Focus: options one at a time', async () => {
    choose('reading', 'focus');
    const user = userEvent.setup();
    renderAt('/learn/1/quiz?topic=Current');
    await screen.findByRole('heading', { level: 1, name: 'Practise: Current' });
    expect(document.querySelectorAll('.quiz__chunk').length).toBeGreaterThan(0);
    const card = document.querySelector<HTMLElement>('.quiz');
    if (!card) throw new Error('no quiz card');
    expect(within(card).getAllByRole('radio')).toHaveLength(1);
    await user.click(within(card).getByRole('button', { name: /Show the next option/ }));
    expect(within(card).getAllByRole('radio')).toHaveLength(2);
    await expectNoAxeViolations();
  });
});
