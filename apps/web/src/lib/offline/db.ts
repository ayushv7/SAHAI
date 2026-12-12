import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ChapterDetail, DiagramSet, Quiz, QuizAttempt, TutorPack } from '@saha/shared';

/** Everything a student needs to use a chapter with no network. */
export interface ChapterBundle {
  chapter: ChapterDetail;
  tutor: TutorPack;
  quiz: Quiz;
  diagrams: DiagramSet;
  savedAt: string;
}

export interface QueuedItem {
  id: string;
  kind: 'quiz-attempt';
  payload: QuizAttempt;
  tries: number;
  /** Epoch ms before which this item is not retried. */
  notBefore: number;
}

interface SahaDB extends DBSchema {
  chapters: { key: number; value: ChapterBundle };
  attempts: { key: string; value: QuizAttempt; indexes: { chapter: number } };
  queue: { key: string; value: QueuedItem };
}

let opening: Promise<IDBPDatabase<SahaDB>> | null = null;

export function database(): Promise<IDBPDatabase<SahaDB>> {
  opening ??= openDB<SahaDB>('saha', 1, {
    upgrade(db) {
      db.createObjectStore('chapters', { keyPath: 'chapter.id' });
      db.createObjectStore('attempts', { keyPath: 'id' }).createIndex('chapter', 'chapter_id');
      db.createObjectStore('queue', { keyPath: 'id' });
    },
  });
  return opening;
}

/** Tests only: forget the open connection so each test gets a fresh database. */
export function resetDatabaseForTests(): void {
  opening = null;
}
