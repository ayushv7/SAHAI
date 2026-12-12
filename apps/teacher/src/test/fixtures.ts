import type {
  AuthStatus,
  ChapterDetail,
  ChapterInsights,
  Overview,
  ReviewItem,
  SessionSummary,
  TeacherHealth,
} from '@saha/shared';

export const liveSession: SessionSummary = {
  id: 3,
  chapter_id: 1,
  chapter_title: 'Electric circuits',
  subject: 'Science',
  status: 'live',
  started_at: '2026-12-11T05:00:00+00:00',
  ended_at: null,
};
export const endedSession: SessionSummary = {
  ...liveSession,
  id: 2,
  status: 'ended',
  ended_at: '2026-12-11T05:10:00+00:00',
};

export const chapter: ChapterDetail = {
  id: 1,
  subject: 'Science',
  title: 'Electric circuits',
  created_at: '2026-12-11T04:00:00+00:00',
  files: [
    { id: 1, kind: 'pdf', filename: 'electric-circuits.pdf', url: '/files/1', size_bytes: 4096 },
  ],
  chunks: [
    { id: 10, source: 'pdf', page: 1, text: 'An electric current is a flow of charge.' },
    { id: 11, source: 'pdf', page: 2, text: 'Ohm’s law states that V = IR.' },
  ],
  transcripts: [
    {
      session: endedSession,
      lines: [
        { seq: 1, text: 'Good morning.', offset_ms: 1000 },
        {
          seq: 2,
          text: 'An electric current is a flow of charge through a conductor.',
          offset_ms: 5000,
        },
      ],
    },
  ],
};

export const health: TeacherHealth = {
  lan_host: '192.168.1.20',
  student_port: 8000,
  pin_set: true,
  speech: { kind: 'speech', name: 'Scripted lecture', simulated: true },
};
export const loggedIn: AuthStatus = { pin_set: true, logged_in: true, csrf_token: 'csrf-1' };

export const overview: Overview = {
  chapters: 1,
  classes_held: 4,
  answers: 20,
  correct: 15,
  live: null,
  recent: [
    { id: 1, subject: 'Science', title: 'Electric circuits', created_at: chapter.created_at },
  ],
};

export const reviewItem: ReviewItem = {
  chapter_id: 1,
  chapter_title: 'Electric circuits',
  diagram_id: 'parallel-circuit',
  diagram_title: 'Circuit with a switch, a bulb and two resistors in parallel',
  node_id: 'r2',
  label: 'Resistor R2, 4 ohms',
  label_short: 'R2 = 4 Ω',
  page: 3,
  detail: 'The total resistance is less than the smallest branch resistance.',
};

export const insights: ChapterInsights = {
  chapter_id: 1,
  chapter_title: 'Electric circuits',
  answers: 3,
  topics: [
    { topic: "Ohm's law", answers: 2, correct: 1 },
    { topic: 'Resistance', answers: 0, correct: 0 },
  ],
};

export interface Call {
  url: string;
  method: string;
  body: unknown;
  csrf: string | null;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

/** A fetch stand-in for the teacher server; records every call. */
export function fakeTeacherApi(overrides: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const table: Record<string, unknown> = {
    'GET /api/teacher/auth': loggedIn,
    'GET /api/teacher/health': health,
    'GET /api/teacher/overview': overview,
    'GET /api/chapters': overview.recent,
    'GET /api/chapters/1': chapter,
    'GET /api/sessions/3': liveSession,
    'GET /api/sessions?status=live': [],
    'GET /api/sessions?status=ended': [endedSession],
    'GET /api/teacher/diagrams/review': [reviewItem],
    'GET /api/teacher/insights/1': insights,
    'POST /api/teacher/sessions': liveSession,
    'POST /api/teacher/sessions/3/end': { ...liveSession, status: 'ended' },
    'POST /api/teacher/auth/logout': { pin_set: true, logged_in: false, csrf_token: null },
    ...overrides,
  };
  const fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
    calls.push({ url, method, body, csrf: headers.get('X-CSRF-Token') });
    const key = `${method} ${url}`;
    if (key.startsWith('PUT /api/teacher/sessions/2/lines/')) {
      const seq = Number(url.split('/').pop());
      return Promise.resolve(
        json({ seq, text: (body as { text: string }).text, offset_ms: 5000, corrected: true }),
      );
    }
    if (key.startsWith('POST /api/teacher/diagrams/')) {
      return Promise.resolve(json(reviewItem));
    }
    if (!(key in table)) return Promise.resolve(json({ detail: 'Not found' }, 404));
    const value = table[key];
    if (value instanceof Response) return Promise.resolve(value);
    return Promise.resolve(json(value));
  };
  return { fetch, calls };
}

export const respond = json;
