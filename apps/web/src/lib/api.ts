import { useNetwork } from '../stores/network';
import type {
  AdaptiveTuneRequest,
  AdaptiveTuneResponse,
  AnalyzeDiagramsRequest,
  ChapterDetail,
  ChapterSummary,
  CloudDiagramHealth,
  DiagramAnalysisJob,
  DiagramAskRequest,
  DiagramAskResponse,
  DiagramRuntimeHealth,
  DiagramSet,
  Chunk,
  HealthResponse,
  PageLayout,
  RecordingOptions,
  SavedNotes,
  SignGlossResponse,
  SignLanguage,
  SignOptions,
  Quiz,
  QuizAttempt,
  SessionStatus,
  SessionSummary,
  StudentDocumentOptions,
  SyncResult,
  TutorAskRequest,
  TutorAskResponse,
  TutorPack,
  UploadJobStatus,
  VoiceNavigateRequest,
  VoiceNavigateResponse,
  VoicePageContext,
} from '@saha/shared';

export class ApiRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
  }

  /** True when the server could not be reached at all (or the demo switch says offline). */
  get offline(): boolean {
    return this.status === 0;
  }
}

function describeDetail(body: unknown, fallback: string): string {
  if (typeof body === 'object' && body !== null && 'detail' in body) {
    const { detail } = body;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) return 'Some fields are missing or invalid.';
  }
  return fallback;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const network = useNetwork.getState();
  if (network.demo === 'offline') {
    throw new ApiRequestError(
      'You are offline (demo network switch). This needs the school server.',
      0,
    );
  }
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    network.setServerReachable(false);
    throw new ApiRequestError(
      'Cannot reach the school server. Check the network and try again.',
      0,
    );
  }
  network.setServerReachable(true);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiRequestError(
      describeDetail(body, `The server answered ${response.status} ${response.statusText}.`),
      response.status,
    );
  }
  return body as T;
}

const jsonInit = (method: string, body: unknown, signal?: AbortSignal): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
  ...(signal ? { signal } : {}),
});

export const api = {
  health: (signal?: AbortSignal) =>
    request<HealthResponse>('/api/health', signal ? { signal } : {}),
  chapters: (signal?: AbortSignal) =>
    request<ChapterSummary[]>('/api/chapters', signal ? { signal } : {}),
  chapter: (id: number, signal?: AbortSignal) =>
    request<ChapterDetail>(`/api/chapters/${id}`, signal ? { signal } : {}),
  tutorPack: (chapterId: number, signal?: AbortSignal) =>
    request<TutorPack>(`/api/chapters/${chapterId}/tutor`, signal ? { signal } : {}),
  askTutor: (chapterId: number, body: TutorAskRequest, signal?: AbortSignal) =>
    request<TutorAskResponse>(
      `/api/chapters/${chapterId}/tutor/ask`,
      jsonInit('POST', body, signal),
    ),
  diagrams: (chapterId: number, signal?: AbortSignal) =>
    request<DiagramSet>(`/api/chapters/${chapterId}/diagrams`, signal ? { signal } : {}),
  diagramHealth: (signal?: AbortSignal) =>
    request<DiagramRuntimeHealth>('/api/diagrams/health', signal ? { signal } : {}),
  diagramCloudHealth: (refresh = false, signal?: AbortSignal) =>
    request<CloudDiagramHealth>(
      `/api/diagrams/cloud-health${refresh ? '?refresh=true' : ''}`,
      signal ? { signal } : {},
    ),
  analyzeDiagrams: (
    chapterId: number,
    body: AnalyzeDiagramsRequest = {},
    signal?: AbortSignal,
    cloudConsent = false,
  ) => {
    const init = jsonInit('POST', body, signal);
    const headers: Record<string, string> = {
      ...(init.headers as Record<string, string>),
    };
    if (cloudConsent) {
      headers['X-Cloud-Diagram-Consent'] = 'granted';
    }
    return request<DiagramAnalysisJob[]>(`/api/chapters/${chapterId}/diagrams/analyze`, {
      ...init,
      headers,
    });
  },
  askDiagram: (
    chapterId: number,
    diagramId: string,
    body: DiagramAskRequest,
    cloudConsent = false,
    signal?: AbortSignal,
  ) => {
    const init = jsonInit('POST', body, signal);
    const headers: Record<string, string> = {
      ...(init.headers as Record<string, string>),
    };
    if (cloudConsent) {
      headers['X-Cloud-Diagram-Consent'] = 'granted';
    }
    return request<DiagramAskResponse>(
      `/api/chapters/${chapterId}/diagrams/${encodeURIComponent(diagramId)}/ask`,
      { ...init, headers },
    );
  },
  diagramJobs: (chapterId: number, signal?: AbortSignal) =>
    request<DiagramAnalysisJob[]>(
      `/api/chapters/${chapterId}/diagrams/jobs`,
      signal ? { signal } : {},
    ),
  cancelDiagramJob: (chapterId: number, jobId: string) =>
    request<DiagramAnalysisJob>(
      `/api/chapters/${chapterId}/diagrams/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: 'POST' },
    ),
  quiz: (chapterId: number, signal?: AbortSignal) =>
    request<Quiz>(`/api/chapters/${chapterId}/quiz`, signal ? { signal } : {}),
  syncAttempts: (attempts: QuizAttempt[]) =>
    request<SyncResult>('/api/quiz-attempts', jsonInit('POST', attempts)),
  sessions: (status: SessionStatus, signal?: AbortSignal) =>
    request<SessionSummary[]>(`/api/sessions?status=${status}`, signal ? { signal } : {}),
  session: (id: number, signal?: AbortSignal) =>
    request<SessionSummary>(`/api/sessions/${id}`, signal ? { signal } : {}),
  documentOptions: (signal?: AbortSignal) =>
    request<StudentDocumentOptions>('/api/student/documents/options', signal ? { signal } : {}),
  documents: (signal?: AbortSignal) =>
    request<ChapterSummary[]>('/api/student/documents', signal ? { signal } : {}),
  uploadDocument: (file: File, language: string, cloud = false) => {
    const body = new FormData();
    body.set('file', file);
    body.set('language', language);
    if (cloud) body.set('cloud', 'true');
    return request<UploadJobStatus>('/api/student/documents', { method: 'POST', body });
  },
  documentJob: (jobId: string, signal?: AbortSignal) =>
    request<UploadJobStatus>(
      `/api/student/documents/jobs/${encodeURIComponent(jobId)}`,
      signal ? { signal } : {},
    ),
  chapterNotes: (chapterId: number, signal?: AbortSignal) =>
    request<SavedNotes[]>(`/api/chapters/${chapterId}/notes`, signal ? { signal } : {}),
  recordingOptions: (signal?: AbortSignal) =>
    request<RecordingOptions>('/api/student/recordings/options', signal ? { signal } : {}),
  startRecording: () => request<ChapterSummary>('/api/student/recordings', { method: 'POST' }),
  recordingAudio: (chapterId: number, audio: Blob, filename: string) => {
    const body = new FormData();
    body.set('audio', audio, filename);
    return request<Chunk[]>(`/api/student/recordings/${chapterId}/audio`, { method: 'POST', body });
  },
  recordingNotes: (chapterId: number) =>
    request<SavedNotes>(`/api/student/recordings/${chapterId}/notes`, { method: 'POST' }),
  signOptions: (signal?: AbortSignal) =>
    request<SignOptions>('/api/sign/options', signal ? { signal } : {}),
  signGloss: (text: string, language: SignLanguage | null, signal?: AbortSignal) =>
    request<SignGlossResponse>(
      '/api/sign/gloss',
      jsonInit('POST', language ? { text, language } : { text }, signal),
    ),
  pages: (chapterId: number, signal?: AbortSignal) =>
    request<PageLayout[]>(`/api/chapters/${chapterId}/pages`, signal ? { signal } : {}),
  deleteDocument: (id: number) =>
    request<{ deleted: number }>(`/api/student/documents/${id}`, { method: 'DELETE' }),
  voiceNavigate: (body: VoiceNavigateRequest, signal?: AbortSignal) =>
    request<VoiceNavigateResponse>('/api/voice/navigate', jsonInit('POST', body, signal)),
  voiceNavigateAudio: (
    audio: Blob,
    currentPath: string,
    pathways: readonly string[],
    filename = 'voice-command.wav',
    pageContext?: VoicePageContext,
  ) => {
    const body = new FormData();
    body.set('audio', audio, filename);
    body.set('current_path', currentPath);
    body.set('pathways_json', JSON.stringify(pathways));
    if (pageContext) {
      body.set('page_context_json', JSON.stringify(pageContext));
    }
    return request<VoiceNavigateResponse>('/api/voice/navigate-audio', {
      method: 'POST',
      body,
    });
  },
  tuneComfort: (body: AdaptiveTuneRequest, signal?: AbortSignal) =>
    request<AdaptiveTuneResponse>('/api/adaptive/tune', jsonInit('POST', body, signal)),
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}
