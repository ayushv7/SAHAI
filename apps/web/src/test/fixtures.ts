import type { ChapterDetail, HealthResponse, SessionSummary } from '@saha/shared';
import { samplePack } from './sampleChapter';
import quizFile from '../../../../fixtures/quiz/electric-circuits.json';
import diagramFile from '../../../../fixtures/diagrams/electric-circuits.json';
import type { Diagram, DiagramSet, Quiz, QuizAttempt } from '@saha/shared';

export const sampleQuiz: Quiz = { questions: quizFile.questions };

export const sampleDiagrams: DiagramSet = {
  extractor: { kind: 'diagram', name: 'Pre-verified graph', simulated: true },
  diagrams: diagramFile.diagrams as Diagram[],
};

export const health: HealthResponse = {
  status: 'ok',
  lan_host: '192.168.1.20',
  providers: [
    { kind: 'speech', name: 'Scripted lecture', simulated: true },
    { kind: 'tutor', name: 'Cached answers', simulated: true },
  ],
};

export const endedSession: SessionSummary = {
  id: 3,
  chapter_id: 1,
  chapter_title: 'Electric circuits',
  subject: 'Science',
  status: 'ended',
  started_at: '2026-12-11T05:00:00+00:00',
  ended_at: '2026-12-11T05:01:00+00:00',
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
    { id: 11, source: 'pdf', page: 1, text: 'A switch opens or closes the circuit.' },
    { id: 12, source: 'pdf', page: 2, text: 'Ohm’s law states that V = IR.' },
    { id: 13, source: 'notes', page: null, text: 'Current is not used up by the bulb.' },
    { id: 14, source: 'transcript', page: null, text: 'Good morning. Today we start.' },
  ],
  transcripts: [
    {
      session: endedSession,
      lines: [
        { seq: 1, text: 'Good morning. Today we start the chapter.', offset_ms: 1000 },
        { seq: 2, text: 'Ohm’s law connects the three quantities.', offset_ms: 5000 },
      ],
    },
  ],
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** A fetch stand-in that answers the API routes the pages call. */
export function fakeFetch(routes: Record<string, unknown> = {}) {
  const table: Record<string, unknown> = {
    '/api/health': health,
    '/api/chapters': [chapter],
    '/api/chapters/1': chapter,
    '/api/chapters/1/tutor': samplePack,
    '/api/chapters/1/quiz': sampleQuiz,
    '/api/chapters/1/diagrams': sampleDiagrams,
    '/api/sessions?status=live': [],
    '/api/sessions/3': endedSession,
    ...routes,
  };
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === '/api/quiz-attempts' && typeof init?.body === 'string') {
      const attempts = JSON.parse(init.body) as QuizAttempt[];
      return Promise.resolve(json({ accepted: attempts.map((a) => a.id), rejected: [] }));
    }
    return Promise.resolve(url in table ? json(table[url]) : json({ detail: 'Not found' }, 404));
  };
}
