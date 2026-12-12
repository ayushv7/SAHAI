import type { ChapterSummary, DiagramSet, Quiz, TutorPack } from '@saha/shared';
import { api, ApiRequestError } from '../api';
import { database, type ChapterBundle } from './db';

export interface LoadedBundle extends ChapterBundle {
  /** network: fresh from the school server; device: the copy saved on this device. */
  from: 'network' | 'device';
  /** Non-null when an optional sub-resource failed while the chapter itself still loaded. */
  diagramError?: string | null;
  tutorError?: string | null;
  quizError?: string | null;
}

function verifiedOnlyCachedDiagrams(saved: ChapterBundle | undefined): DiagramSet {
  const savedDiagrams = saved?.diagrams;
  if (!savedDiagrams) {
    return {
      extractor: { kind: 'diagram', name: 'Diagram service unavailable', simulated: false },
      diagrams: [],
    };
  }
  const verifiedOnly = savedDiagrams.diagrams
    .filter((d) => d.nodes.every((n) => n.verified) && d.edges.every((e) => e.verified !== false))
    .map((d) => ({ ...d, origin: 'cached-verified' as const, cached: true }));
  return {
    extractor: savedDiagrams.extractor,
    diagrams: verifiedOnly,
  };
}

function errorDetail(reason: unknown, fallback: string): string {
  if (reason instanceof Error && reason.message) return reason.message;
  return fallback;
}

/**
 * Server first (saving fresh slices on the device), isolating optional sub-resource failures
 * (diagrams / tutor / quiz) so one broken endpoint does not block reading the whole chapter.
 */
type Settled<T> = { status: 'fulfilled'; value: T } | { status: 'rejected'; reason: unknown };

async function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  try {
    return { status: 'fulfilled', value: await promise };
  } catch (reason: unknown) {
    return { status: 'rejected', reason };
  }
}

export async function loadChapterBundle(id: number, signal?: AbortSignal): Promise<LoadedBundle> {
  const [chapterRes, tutorRes, quizRes, diagramsRes] = await Promise.all([
    settle(api.chapter(id, signal)),
    settle(api.tutorPack(id, signal)),
    settle(api.quiz(id, signal)),
    settle(api.diagrams(id, signal)),
  ]);

  if (chapterRes.status === 'rejected') {
    const error = chapterRes.reason;
    if (!(error instanceof ApiRequestError && error.offline)) throw error;
    const saved = await (await database()).get('chapters', id);
    if (!saved) {
      throw new ApiRequestError(
        'You are offline and this chapter has not been opened on this device yet.',
        0,
      );
    }
    // Copies saved before diagrams existed (P4) have none; the rest still works offline.
    const savedDiagrams = (saved as Partial<ChapterBundle>).diagrams ?? {
      extractor: { kind: 'diagram', name: 'Pre-verified graph', simulated: true },
      diagrams: [],
    };
    const diagrams: DiagramSet = {
      ...savedDiagrams,
      diagrams: savedDiagrams.diagrams.map((d) => {
        const allVerified =
          d.nodes.every((n) => n.verified) && d.edges.every((e) => e.verified !== false);
        return allVerified
          ? { ...d, origin: 'cached-verified' as const, cached: true }
          : { ...d, cached: true };
      }),
    };
    return {
      ...saved,
      diagrams,
      from: 'device',
      diagramError: null,
      tutorError: null,
      quizError: null,
    };
  }

  const chapter = chapterRes.value;
  const db = await database();
  const saved = await db.get('chapters', id).catch(() => undefined);

  const tutor: TutorPack =
    tutorRes.status === 'fulfilled'
      ? tutorRes.value
      : (saved?.tutor ?? {
          provider: { kind: 'tutor', name: 'Cached answers', simulated: true },
          answers: [],
        });
  const tutorError =
    tutorRes.status === 'rejected'
      ? errorDetail(tutorRes.reason, 'Tutor pack could not be loaded.')
      : null;

  const quiz: Quiz =
    quizRes.status === 'fulfilled' ? quizRes.value : (saved?.quiz ?? { questions: [] });
  const quizError =
    quizRes.status === 'rejected'
      ? errorDetail(quizRes.reason, 'Practice quiz could not be loaded.')
      : null;

  const diagrams: DiagramSet =
    diagramsRes.status === 'fulfilled' ? diagramsRes.value : verifiedOnlyCachedDiagrams(saved);
  const diagramError =
    diagramsRes.status === 'rejected'
      ? errorDetail(diagramsRes.reason, 'Diagrams could not be loaded.')
      : null;

  const bundleToCache: ChapterBundle = {
    chapter,
    tutor: tutorRes.status === 'fulfilled' ? tutorRes.value : tutor,
    quiz: quizRes.status === 'fulfilled' ? quizRes.value : quiz,
    // Keep prior full offline cache intact if server diagram fetch returned an error.
    diagrams:
      diagramsRes.status === 'fulfilled' ? diagramsRes.value : (saved?.diagrams ?? diagrams),
    savedAt: new Date().toISOString(),
  };
  await db.put('chapters', bundleToCache);

  return {
    chapter,
    tutor,
    quiz,
    diagrams,
    savedAt: bundleToCache.savedAt,
    from: 'network',
    diagramError,
    tutorError,
    quizError,
  };
}

export interface ChapterList {
  chapters: ChapterSummary[];
  from: 'network' | 'device';
}

/** All chapters from the server, or the ones saved on this device when offline. */
export async function listChapters(signal?: AbortSignal): Promise<ChapterList> {
  try {
    return { chapters: await api.chapters(signal), from: 'network' };
  } catch (error) {
    if (!(error instanceof ApiRequestError && error.offline)) throw error;
    const saved = await (await database()).getAll('chapters');
    return {
      chapters: saved.map(({ chapter: { id, subject, title, created_at } }) => ({
        id,
        subject,
        title,
        created_at,
      })),
      from: 'device',
    };
  }
}
