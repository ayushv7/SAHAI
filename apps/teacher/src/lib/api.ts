import type {
  Chunk,
  CloudFeature,
  CloudStatus,
  SavedNotes,
  SignClip,
  SignLanguage,
  AudioChunkResponse,
  AuthStatus,
  ChapterDetail,
  ChapterFile,
  ChapterInsights,
  ChapterSummary,
  Overview,
  QuizQuestion,
  ReadinessResponse,
  ReviewItem,
  SessionStatus,
  SessionSummary,
  TeacherChapterQuiz,
  TeacherHealth,
  TranscriptLine,
  UploadJobStatus,
} from '@saha/shared';

export class ApiError extends Error {
  readonly status: number;
  /** Seconds to wait, when the server asked (login back-off). */
  readonly retryAfter: number | null;

  constructor(message: string, status: number, retryAfter: number | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/** The login's CSRF token, sent on every write. Kept in memory only, never in storage. */
let csrfToken: string | null = null;
export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

function detailOf(body: unknown, fallback: string): string {
  if (typeof body === 'object' && body !== null && 'detail' in body) {
    const { detail } = body;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) return 'Some fields are missing or invalid.';
  }
  return fallback;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  const method = (init.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && csrfToken) headers.set('X-CSRF-Token', csrfToken);
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    throw new ApiError('Cannot reach the teacher server. Check that it is running.', 0);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const retry = response.headers.get('Retry-After');
    throw new ApiError(
      detailOf(body, `The server answered ${response.status}.`),
      response.status,
      retry ? Number(retry) : null,
    );
  }
  return body as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const opt = (signal?: AbortSignal): RequestInit => (signal ? { signal } : {});

export const api = {
  health: (signal?: AbortSignal) => request<TeacherHealth>('/api/teacher/health', opt(signal)),
  ready: (signal?: AbortSignal) => request<ReadinessResponse>('/api/teacher/ready', opt(signal)),
  auth: (signal?: AbortSignal) => request<AuthStatus>('/api/teacher/auth', opt(signal)),
  setUp: (pin: string) => request<AuthStatus>('/api/teacher/auth/setup', json('POST', { pin })),
  logIn: (pin: string) => request<AuthStatus>('/api/teacher/auth/login', json('POST', { pin })),
  logOut: () => request<AuthStatus>('/api/teacher/auth/logout', { method: 'POST' }),
  overview: (signal?: AbortSignal) => request<Overview>('/api/teacher/overview', opt(signal)),
  chapters: (signal?: AbortSignal) => request<ChapterSummary[]>('/api/chapters', opt(signal)),
  chapter: (id: number, signal?: AbortSignal) =>
    request<ChapterDetail>(`/api/chapters/${id}`, opt(signal)),
  sessions: (status: SessionStatus, signal?: AbortSignal) =>
    request<SessionSummary[]>(`/api/sessions?status=${status}`, opt(signal)),
  session: (id: number, signal?: AbortSignal) =>
    request<SessionSummary>(`/api/sessions/${id}`, opt(signal)),
  startClass: (chapterId: number) =>
    request<SessionSummary>('/api/teacher/sessions', json('POST', { chapter_id: chapterId })),
  endClass: (id: number) =>
    request<SessionSummary>(`/api/teacher/sessions/${id}/end`, { method: 'POST' }),
  correctLine: (sessionId: number, seq: number, text: string) =>
    request<TranscriptLine>(
      `/api/teacher/sessions/${sessionId}/lines/${seq}`,
      json('PUT', { text }),
    ),
  shareFile: (chapterId: number, file: File) => {
    const form = new FormData();
    form.set('file', file);
    return request<ChapterFile>(`/api/teacher/chapters/${chapterId}/files`, {
      method: 'POST',
      body: form,
    });
  },
  uploadAudio: (
    sessionId: number,
    audio: Blob,
    options: { offsetMs?: number; retainAudio?: boolean; filename?: string } = {},
  ) => {
    const form = new FormData();
    form.set('audio', audio, options.filename ?? 'chunk.wav');
    if (options.offsetMs !== undefined) form.set('offset_ms', String(options.offsetMs));
    form.set('retain_audio', String(Boolean(options.retainAudio)));
    return request<AudioChunkResponse>(`/api/teacher/sessions/${sessionId}/audio`, {
      method: 'POST',
      body: form,
    });
  },
  reviewQueue: (signal?: AbortSignal) =>
    request<ReviewItem[]>('/api/teacher/diagrams/review', opt(signal)),
  verifyLabel: (item: ReviewItem, label: string, labelShort: string) =>
    request<ReviewItem>(
      `/api/teacher/diagrams/${item.chapter_id}/${item.diagram_id}/${item.node_id}/verify`,
      json('POST', { label, label_short: labelShort }),
    ),
  verifyEdge: (item: ReviewItem, connectionType: string | null) =>
    request<ReviewItem>(
      `/api/teacher/diagrams/${item.chapter_id}/${item.diagram_id}/edges/${item.edge_id ?? item.node_id}/verify`,
      json('POST', { connection_type: connectionType, verified: true }),
    ),
  insights: (chapterId: number, signal?: AbortSignal) =>
    request<ChapterInsights>(`/api/teacher/insights/${chapterId}`, opt(signal)),
  uploadJob: (jobId: string, signal?: AbortSignal) =>
    request<UploadJobStatus>(`/api/teacher/chapters/jobs/${jobId}`, opt(signal)),
  classNotes: (sessionId: number, cloud = false) =>
    request<SavedNotes>(`/api/teacher/sessions/${sessionId}/notes${cloud ? '?cloud=true' : ''}`, {
      method: 'POST',
    }),
  cloud: (signal?: AbortSignal) => request<CloudStatus>('/api/teacher/cloud', opt(signal)),
  setCloudKey: (apiKey: string | null) =>
    request<CloudStatus>('/api/teacher/cloud/key', json('PUT', { api_key: apiKey })),
  cloudModels: () => request<string[]>('/api/teacher/cloud/models'),
  setCloudModel: (model: string) =>
    request<CloudStatus>('/api/teacher/cloud/model', json('PUT', { model })),
  setCloudFeature: (feature: CloudFeature, enabled: boolean, disclosureAccepted: boolean) =>
    request<CloudStatus>(
      `/api/teacher/cloud/features/${feature}`,
      json('PUT', { enabled, disclosure_accepted: disclosureAccepted }),
    ),
  studentRecording: (signal?: AbortSignal) =>
    request<{ allowed: boolean }>('/api/teacher/settings/student-recording', opt(signal)),
  setStudentRecording: (allowed: boolean) =>
    request<{ allowed: boolean }>(
      '/api/teacher/settings/student-recording',
      json('PUT', { allowed }),
    ),
  signClips: (language: SignLanguage, signal?: AbortSignal) =>
    request<SignClip[]>(`/api/teacher/sign-lexicon?language=${language}`, opt(signal)),
  addSignClip: (language: SignLanguage, gloss: string, clip: File) => {
    const form = new FormData();
    form.set('language', language);
    form.set('gloss', gloss);
    form.set('clip', clip);
    return request<SignClip>('/api/teacher/sign-lexicon', { method: 'POST', body: form });
  },
  deleteSignClip: (id: number) =>
    request<{ deleted: number }>(`/api/teacher/sign-lexicon/${id}`, { method: 'DELETE' }),
  reviewChunks: (chapterId: number, signal?: AbortSignal) =>
    request<Chunk[]>(`/api/teacher/chapters/${chapterId}/review`, opt(signal)),
  correctChunk: (chapterId: number, chunkId: number, text: string) =>
    request<Chunk>(`/api/teacher/chapters/${chapterId}/chunks/${chunkId}`, json('PUT', { text })),
  studentDocuments: (signal?: AbortSignal) =>
    request<{ count: number }>('/api/teacher/student-documents', opt(signal)),
  deleteStudentDocuments: () =>
    request<{ deleted: number }>('/api/teacher/student-documents', { method: 'DELETE' }),
  deleteChapter: (chapterId: number) =>
    request<{ deleted: number }>(`/api/teacher/chapters/${chapterId}`, { method: 'DELETE' }),
  generateQuiz: (chapterId: number) =>
    request<TeacherChapterQuiz>(`/api/teacher/chapters/${chapterId}/quiz/generate`, {
      method: 'POST',
    }),
  verifyQuiz: (chapterId: number, questions: QuizQuestion[]) =>
    request<TeacherChapterQuiz>(
      `/api/teacher/chapters/${chapterId}/quiz`,
      json('PUT', { questions, verified: true }),
    ),
};

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function pollUploadJob(
  initial: UploadJobStatus,
  onStatus?: (job: UploadJobStatus) => void,
): Promise<ChapterDetail> {
  let job = initial;
  onStatus?.(job);
  while (job.status === 'queued' || job.status === 'processing') {
    await waitMs(250);
    job = await api.uploadJob(job.job_id);
    onStatus?.(job);
  }
  if (job.status === 'error') {
    throw new ApiError(job.error ?? 'Processing the chapter failed.', 422);
  }
  if (!job.chapter) {
    throw new ApiError('Upload finished without chapter details.', 500);
  }
  return job.chapter;
}

/**
 * Uploads a chapter with progress (fetch cannot report upload progress, so this uses XHR).
 * `onProgress` gets 0–1 while bytes are sent; when the server returns 202 it polls page/OCR progress.
 */
export function uploadChapter(
  form: FormData,
  onProgress: (fraction: number) => void,
  onStatus?: (job: UploadJobStatus) => void,
): Promise<ChapterDetail> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/teacher/chapters');
    xhr.withCredentials = true;
    xhr.setRequestHeader('Accept', 'application/json');
    if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = null;
      }
      if (xhr.status === 202 && body !== null && typeof body === 'object' && 'job_id' in body) {
        void pollUploadJob(body as UploadJobStatus, onStatus).then(resolve, reject);
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as ChapterDetail);
      else reject(new ApiError(detailOf(body, `The server answered ${xhr.status}.`), xhr.status));
    };
    xhr.onerror = () => {
      reject(new ApiError('Cannot reach the teacher server. Check that it is running.', 0));
    };
    xhr.send(form);
  });
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}
