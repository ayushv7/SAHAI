import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SavedNotes } from '@saha/shared';
import { expectNoAxeViolations } from '../../test/axe';
import { fakeFetch } from '../../test/fixtures';
import { NotesPanel, notesMarkdown } from './NotesPanel';
import { RecordLesson } from './RecordLesson';

const saved: SavedNotes = {
  id: 1,
  owner_kind: 'teacher',
  session_id: 3,
  chapter_id: 1,
  created_at: '2026-12-12T00:00:00+00:00',
  model: 'qwen3.5:4b-q4_K_M',
  dropped_points: 1,
  notes: {
    title: 'Electric circuits',
    sections: [
      {
        heading: 'Formulas',
        points: [{ kind: 'formula', text: 'V equals I times R', source_line_seqs: [9] }],
      },
    ],
  },
};

describe('Notes from recordings', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows notes with their label, cited lines and a Markdown download', async () => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch({ '/api/chapters/1/notes': [saved] })));
    render(<NotesPanel chapterId={1} />);
    expect(await screen.findByRole('heading', { name: 'Electric circuits' })).toBeVisible();
    expect(
      screen.getByText(/AI notes from the recording — check against the transcript/),
    ).toHaveTextContent('1 point(s) were left out');
    expect(screen.getByText(/transcript line 9/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Download notes as Markdown' })).toHaveAttribute(
      'download',
      'Electric circuits.md',
    );
    expect(notesMarkdown(saved)).toContain('- **Formula:** V equals I times R (lines 9)');
    await expectNoAxeViolations();
  });

  it('shows nothing when a chapter has no notes', async () => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch({ '/api/chapters/1/notes': [] })));
    const { container } = render(<NotesPanel chapterId={1} />);
    await vi.waitFor(() => {
      expect(container).toBeEmptyDOMElement();
    });
  });

  it('asks for the teacher’s permission and respects a teacher who turned recording off', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        fakeFetch({
          '/api/student/recordings/options': { allowed: true, whisper: true, notes: true },
        }),
      ),
    );
    const { unmount } = render(
      <MemoryRouter>
        <RecordLesson />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Ask your teacher before recording.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Start recording' })).toBeInTheDocument();
    await expectNoAxeViolations();
    unmount();

    vi.stubGlobal(
      'fetch',
      vi.fn(
        fakeFetch({
          '/api/student/recordings/options': { allowed: false, whisper: true, notes: true },
        }),
      ),
    );
    render(
      <MemoryRouter>
        <RecordLesson />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Your teacher has turned off recording.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Start recording' })).not.toBeInTheDocument();
  });
});

describe('Record this lesson without server Whisper', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('falls back to labelled browser speech, shows lines and offers signs', async () => {
    let instance: { onresult: ((e: unknown) => void) | null } | null = null;
    class FakeRecognition {
      lang = '';
      continuous = false;
      interimResults = true;
      onresult: ((e: unknown) => void) | null = null;
      onerror = null;
      onend = null;
      constructor() {
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        instance = this;
      }
      start() {}
      stop() {}
    }
    vi.stubGlobal('webkitSpeechRecognition', FakeRecognition);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        fakeFetch({
          '/api/student/recordings/options': { allowed: true, whisper: false, notes: false },
          '/api/sign/gloss': { language: 'isl', glossed_by: 'word-order', tokens: [] },
        }),
      ),
    );
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <RecordLesson />
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole('button', { name: 'Start listening' }));
    expect(screen.getByText(/Browser speech · online/)).toBeVisible();
    act(() => {
      instance?.onresult?.({
        resultIndex: 0,
        results: [
          Object.assign([{ transcript: 'Current flows in a closed loop.' }], { isFinal: true }),
        ],
      });
    });
    expect(screen.getByText('Current flows in a closed loop.')).toBeVisible();
    await user.click(screen.getByLabelText(/Show signs beside the transcript/));
    expect(screen.getByText(/Experimental sign view \(machine-generated\)/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Stop listening' }));
    await expectNoAxeViolations();
  });
});
