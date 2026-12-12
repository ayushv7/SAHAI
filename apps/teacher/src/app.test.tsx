import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from './app';
import { expectNoAxeViolations } from './test/axe';
import { FakeSocket } from './test/fakeSocket';
import { fakeTeacherApi, liveSession, overview, respond } from './test/fixtures';

function renderAt(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sign-in', () => {
  it('asks for a new PIN on first run, checks it, then opens the console', async () => {
    const api = fakeTeacherApi({
      'GET /api/teacher/auth': { pin_set: false, logged_in: false, csrf_token: null },
      'POST /api/teacher/auth/setup': { pin_set: true, logged_in: true, csrf_token: 'csrf-9' },
    });
    vi.stubGlobal('fetch', vi.fn(api.fetch));
    const user = userEvent.setup();
    renderAt('/');
    expect(await screen.findByRole('heading', { name: 'Set a teacher PIN' })).toBeInTheDocument();
    await expectNoAxeViolations();
    await user.type(screen.getByLabelText('PIN'), '1234');
    await user.click(screen.getByRole('button', { name: 'Set PIN and continue' }));
    expect(screen.getByRole('alert')).toHaveTextContent('6 to 12 digits');
    await user.clear(screen.getByLabelText('PIN'));
    await user.type(screen.getByLabelText('PIN'), '246810');
    await user.type(screen.getByLabelText('Type the PIN again'), '246811');
    await user.click(screen.getByRole('button', { name: 'Set PIN and continue' }));
    expect(screen.getByRole('alert')).toHaveTextContent('do not match');
    await user.clear(screen.getByLabelText('Type the PIN again'));
    await user.type(screen.getByLabelText('Type the PIN again'), '246810');
    await user.click(screen.getByRole('button', { name: 'Set PIN and continue' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    // Later writes carry the CSRF token from setup.
    await user.click(screen.getByRole('button', { name: 'Start a class' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.url === '/api/teacher/sessions')?.csrf).toBe('csrf-9');
    });
  });

  it('logs in, and explains the back-off after too many tries', async () => {
    const api = fakeTeacherApi({
      'GET /api/teacher/auth': { pin_set: true, logged_in: false, csrf_token: null },
      'POST /api/teacher/auth/login': respond({ detail: 'Too many attempts.' }, 429, {
        'Retry-After': '4',
      }),
    });
    vi.stubGlobal('fetch', vi.fn(api.fetch));
    const user = userEvent.setup();
    renderAt('/');
    await user.type(await screen.findByLabelText('PIN'), '000000');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 4 seconds.');
  });
});

describe('console pages', () => {
  it('dashboard: live class card, counters and recent uploads; no teacher ranking', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        fakeTeacherApi({ 'GET /api/teacher/overview': { ...overview, live: liveSession } }).fetch,
      ),
    );
    renderAt('/');
    expect(await screen.findByRole('link', { name: /Open the live class/ })).toHaveAttribute(
      'href',
      '/class/3',
    );
    const stats = screen.getByRole('region', { name: 'Class progress' });
    expect(within(stats).getByText('75', { selector: '.visually-hidden' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Teacher' })).toHaveTextContent(
      /Dashboard.*Upload.*Live class.*Transcripts.*Diagram review.*Class insights/,
    );
    await expectNoAxeViolations();
  });

  it('live class: QR to the student server, joined devices and ending the class', async () => {
    const api = fakeTeacherApi();
    vi.stubGlobal('fetch', vi.fn(api.fetch));
    const user = userEvent.setup();
    renderAt('/class/3');
    expect(
      await screen.findByRole('img', {
        name: 'QR code that opens http://192.168.1.20:8000/classroom/3',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('0003')).toBeInTheDocument();
    const socket = FakeSocket.last;
    if (!socket) throw new Error('no socket');
    expect(socket.url).toMatch(/\/ws\/teacher\/sessions\/3$/);
    socket.push({ type: 'hello', session_id: 3, status: 'live', lines: [] });
    socket.push({ type: 'final', line: { seq: 1, text: 'Good morning.', offset_ms: 0 } });
    socket.push({
      type: 'devices',
      devices: [
        { id: 'a', label: 'Android phone · Chrome', joined_at: '2026-12-11T05:01:00+00:00' },
      ],
    });
    expect(screen.getByRole('region', { name: 'Caption monitor' })).toHaveTextContent(
      'Good morning.',
    );
    expect(screen.getByText('1 student device connected')).toBeInTheDocument();
    await expectNoAxeViolations();
    await user.click(screen.getByRole('button', { name: /End class/ }));
    await waitFor(() => {
      expect(
        api.calls.some((c) => c.url === '/api/teacher/sessions/3/end' && c.csrf === 'csrf-1'),
      ).toBe(true);
    });
    socket.push({ type: 'end' });
    expect(await screen.findByText('Class ended.')).toBeInTheDocument();
  });

  it('live class shows Scripted demo badge by default without mic controls', async () => {
    const scriptedApi = fakeTeacherApi();
    vi.stubGlobal('fetch', vi.fn(scriptedApi.fetch));
    renderAt('/class/3');
    expect(await screen.findByText('Scripted demo')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Start microphone/ })).toBeNull();
    await expectNoAxeViolations();
  });

  it('live class captures teacher mic audio in Local Whisper mode with privacy default', async () => {
    const tracks = [{ stop: vi.fn() }];
    const fakeStream = { getTracks: () => tracks } as unknown as MediaStream;
    let getUserMediaImpl: () => Promise<MediaStream> = vi.fn(() =>
      Promise.reject<MediaStream>(new DOMException('Denied', 'NotAllowedError')),
    );
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: () => getUserMediaImpl(),
      },
    });

    class FakeMediaRecorder {
      mimeType = 'audio/webm';
      state: 'inactive' | 'recording' = 'inactive';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['webm'], { type: 'audio/webm' }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);

    const whisperApi = fakeTeacherApi({
      'GET /api/teacher/health': {
        lan_host: '192.168.1.20',
        student_port: 8000,
        pin_set: true,
        speech: { kind: 'speech', name: 'Local Whisper', simulated: false },
      },
      'POST /api/teacher/sessions/3/audio': {
        lines: [{ seq: 1, text: 'Hello from mic.', offset_ms: 100 }],
        retained: false,
      },
    });
    vi.stubGlobal('fetch', vi.fn(whisperApi.fetch));

    const user = userEvent.setup();
    renderAt('/class/3');
    expect(await screen.findByText('Local Whisper')).toBeInTheDocument();
    const retainBox = screen.getByRole('checkbox', {
      name: /Save raw audio clips on the school server/,
    });
    expect(retainBox).not.toBeChecked();
    await expectNoAxeViolations();

    // Permission denied surfaces a clear status & error.
    await user.click(screen.getByRole('button', { name: /Start microphone/ }));
    expect(await screen.findByText('Microphone permission denied')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/Microphone permission was denied/);

    // Allow mic -> records -> uploads chunk on stop with retain_audio=false by default.
    getUserMediaImpl = vi.fn(() => Promise.resolve(fakeStream));
    await user.click(screen.getByRole('button', { name: /Start microphone/ }));
    expect(await screen.findByText('Recording live audio')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Stop microphone/ }));

    await waitFor(() => {
      expect(
        whisperApi.calls.some(
          (c) => c.url === '/api/teacher/sessions/3/audio' && c.csrf === 'csrf-1',
        ),
      ).toBe(true);
    });
    const audioCall = whisperApi.calls.find((c) => c.url === '/api/teacher/sessions/3/audio');
    expect(audioCall?.body).toBeInstanceOf(FormData);
    expect((audioCall?.body as FormData).get('retain_audio')).toBe('false');
    expect(tracks[0]?.stop).toHaveBeenCalled();
  });

  it('transcripts: correct a line', async () => {
    const api = fakeTeacherApi();
    vi.stubGlobal('fetch', vi.fn(api.fetch));
    const user = userEvent.setup();
    renderAt('/transcripts?session=2');
    await user.click(await screen.findByRole('button', { name: 'Correct the line at 0:05' }));
    const input = screen.getByLabelText('Line at 0:05');
    await user.clear(input);
    await user.type(input, 'An electric current is a flow of charge through a copper wire.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Corrected')).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual({
      text: 'An electric current is a flow of charge through a copper wire.',
    });
    await expectNoAxeViolations();
  });

  it('diagram review: confirm a label and the queue empties', async () => {
    vi.stubGlobal('fetch', vi.fn(fakeTeacherApi().fetch));
    const user = userEvent.setup();
    renderAt('/diagrams');
    expect(await screen.findByText('1 label to check.')).toBeInTheDocument();
    await expectNoAxeViolations();
    await user.click(screen.getByRole('button', { name: 'Confirm as written' }));
    expect(await screen.findByText('Every diagram label is checked.')).toBeInTheDocument();
  });

  it('class insights: aggregate topic mastery only', async () => {
    vi.stubGlobal('fetch', vi.fn(fakeTeacherApi().fetch));
    renderAt('/insights');
    expect(await screen.findByText('50% correct (1 of 2)')).toBeInTheDocument();
    expect(screen.getByText('No answers yet')).toBeInTheDocument();
    expect(
      screen.getByText(/keeps no individual results and never ranks students/),
    ).toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it('upload: shows progress, then what was read from the PDF', async () => {
    vi.stubGlobal('fetch', vi.fn(fakeTeacherApi().fetch));
    const sent: XMLHttpRequestBodyInit[] = [];
    class FakeXhr {
      upload: {
        onprogress:
          ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null;
      } = { onprogress: null };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      status = 0;
      responseText = '';
      withCredentials = false;
      headers: Record<string, string> = {};
      open() {
        return undefined;
      }
      setRequestHeader(name: string, value: string) {
        this.headers[name] = value;
      }
      send(body: XMLHttpRequestBodyInit) {
        sent.push(body);
        this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
        setTimeout(() => {
          this.status = 201;
          this.responseText = JSON.stringify({
            id: 1,
            subject: 'Science',
            title: 'Electric circuits',
            created_at: '2026-12-11T04:00:00+00:00',
            files: [],
            transcripts: [],
            chunks: [
              { id: 1, source: 'pdf', page: 1, text: 'An electric current is a flow of charge.' },
              { id: 2, source: 'pdf', page: 2, text: 'Ohm’s law states that V = IR.' },
            ],
          });
          this.onload?.();
        }, 10);
      }
    }
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    const user = userEvent.setup();
    renderAt('/upload');
    await screen.findByRole('heading', { level: 1, name: 'Upload a chapter' });
    await user.click(screen.getByRole('button', { name: 'Upload chapter' }));
    expect(screen.getByText('Enter a subject.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Subject'), 'Science');
    await user.type(screen.getByLabelText('Chapter title'), 'Electric circuits');
    await user.upload(
      screen.getByLabelText('Choose the chapter PDF'),
      new File(['%PDF-1.4'], 'circuits.pdf', { type: 'application/pdf' }),
    );
    await user.click(screen.getByRole('button', { name: 'Upload chapter' }));
    expect(
      await screen.findByRole('heading', { name: '“Electric circuits” is ready' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Read 2 pages into 2 sections/)).toBeInTheDocument();
    expect(sent).toHaveLength(1);
    await expectNoAxeViolations();
  });

  it('upload: polls background OCR job progress and shows ULR summary', async () => {
    const api = fakeTeacherApi({
      'GET /api/teacher/chapters/jobs/job-1': {
        job_id: 'job-1',
        status: 'done',
        stage: 'done',
        current_page: 2,
        total_pages: 2,
        ocr_pages: 1,
        message: 'Ready (2 pages, 1 OCR).',
        chapter_id: 9,
        chapter: {
          id: 9,
          subject: 'Physics',
          title: 'Optics',
          created_at: '2026-12-11T04:00:00+00:00',
          files: [
            {
              id: 3,
              kind: 'pdf',
              filename: 'optics-scan.pdf',
              url: '/files/3',
              size_bytes: 2048,
            },
          ],
          transcripts: [],
          chunks: [{ id: 10, source: 'pdf', page: 1, text: 'Light reflects off mirrors.' }],
          ulr_summary: {
            schema_version: '1.0',
            original_file_preserved: true,
            ocr_language: 'eng+hin',
            total_pages: 2,
            ocr_pages: 1,
            cached_ocr_pages: 0,
            empty_pages: 0,
            uncertain_pages: [2],
            section_count: 1,
            text_block_count: 3,
            equation_count: 1,
            table_count: 0,
            figure_count: 1,
            question_count: 1,
            learning_objective_count: 0,
            warnings: [
              'Some extracted equations may contain uncertain symbols; verify against the original PDF.',
            ],
          },
        },
      },
    });
    vi.stubGlobal('fetch', vi.fn(api.fetch));
    const sentForms: FormData[] = [];
    class AsyncFakeXhr {
      upload: {
        onprogress:
          ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null;
      } = { onprogress: null };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      status = 0;
      responseText = '';
      withCredentials = false;
      open() {
        return undefined;
      }
      setRequestHeader() {
        return undefined;
      }
      send(body: XMLHttpRequestBodyInit) {
        if (body instanceof FormData) sentForms.push(body);
        this.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 });
        setTimeout(() => {
          this.status = 202;
          this.responseText = JSON.stringify({
            job_id: 'job-1',
            status: 'processing',
            stage: 'ocr',
            current_page: 1,
            total_pages: 2,
            ocr_pages: 1,
            message: 'Running local OCR (1/2)...',
          });
          this.onload?.();
        }, 10);
      }
    }
    vi.stubGlobal('XMLHttpRequest', AsyncFakeXhr);
    const user = userEvent.setup();
    renderAt('/upload');
    await screen.findByRole('heading', { level: 1, name: 'Upload a chapter' });
    await user.type(screen.getByLabelText('Subject'), 'Physics');
    await user.type(screen.getByLabelText('Chapter title'), 'Optics');
    await user.selectOptions(screen.getByLabelText('Scanned-page OCR language'), 'eng+hin');
    await user.upload(
      screen.getByLabelText('Choose the chapter PDF'),
      new File(['%PDF-1.4'], 'optics-scan.pdf', { type: 'application/pdf' }),
    );
    await user.click(screen.getByRole('button', { name: 'Upload chapter' }));
    expect(await screen.findByText(/Running local OCR \(1\/2\)/)).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '“Optics” is ready' })).toBeInTheDocument();
    expect(
      screen.getByText(/Local OCR \(eng\+hin\) processed 1 scanned page\(s\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', {
        name: /Original PDF preserved for comparison \(optics-scan\.pdf\)/,
      }),
    ).toHaveAttribute('href', '/files/3');
    expect(sentForms[0]?.get('ocr_language')).toBe('eng+hin');
    await expectNoAxeViolations();
  });

  it('dashboard: displays system readiness, generates/approves quiz, and removes a chapter', async () => {
    const api = fakeTeacherApi({
      'GET /api/teacher/ready': {
        status: 'degraded',
        environment: 'production',
        database: { ok: true, schema_version: 8, integrity: 'ok' },
        providers: [
          {
            kind: 'speech',
            name: 'Local Whisper',
            state: 'healthy',
            simulated: false,
            detail: 'Model cached.',
          },
          {
            kind: 'tutor',
            name: 'Local model',
            state: 'unavailable',
            simulated: false,
            detail: 'Ollama stopped.',
          },
        ],
      },
      'POST /api/teacher/chapters/1/quiz/generate': {
        chapter_id: 1,
        origin: 'generated-ulr',
        verified: false,
        questions: [
          {
            id: 'q-gen-1',
            topic: 'Circuits',
            page: 1,
            prompt: 'What flows in an electric circuit?',
            options: ['Charge', 'Heat', 'Light', 'Sound'],
            answer_index: 0,
            explanation: 'Charge flows.',
            origin: 'generated-ulr',
          },
        ],
      },
      'PUT /api/teacher/chapters/1/quiz': {
        chapter_id: 1,
        origin: 'teacher-verified',
        verified: true,
        questions: [],
      },
      'DELETE /api/teacher/chapters/1': { deleted: 1 },
    });
    vi.stubGlobal('fetch', vi.fn(api.fetch));
    const user = userEvent.setup();
    renderAt('/');

    expect(
      await screen.findByRole('heading', { name: /System status \(production\)/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Ollama stopped\./)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Generate quiz' }));
    const approve = await screen.findByRole('button', { name: 'Approve 1 questions' });
    await user.click(approve);
    await waitFor(() => {
      expect(
        api.calls.some((c) => c.url === '/api/teacher/chapters/1/quiz' && c.method === 'PUT'),
      ).toBe(true);
    });

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('button', { name: 'Confirm remove' }));
    await waitFor(() => {
      expect(
        api.calls.some((c) => c.url === '/api/teacher/chapters/1' && c.method === 'DELETE'),
      ).toBe(true);
    });
  });
});
