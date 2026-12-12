import { useEffect, useState } from 'react';
import type { QuizAttempt } from '@saha/shared';
import { attemptsFor, useSync } from '../offline/sync';

/** This device's quiz attempts for a chapter, re-read whenever a new one is recorded. */
export function useAttempts(chapterId: number): QuizAttempt[] {
  const version = useSync((s) => s.version);
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  useEffect(() => {
    let live = true;
    void attemptsFor(chapterId).then((found) => {
      if (live) setAttempts(found);
    });
    return () => {
      live = false;
    };
  }, [chapterId, version]);
  return attempts;
}
