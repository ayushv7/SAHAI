import type { Citation, RetrievedPassage } from '@saha/shared';

type Located = Pick<Citation | RetrievedPassage, 'source' | 'page'>;

export function shortLabel({ source, page }: Located): string {
  if (source === 'notes') return 'Notes';
  if (source === 'transcript') return 'Class';
  return `p. ${page ?? '?'}`;
}

export function longLabel({ source, page }: Located): string {
  if (source === 'notes') return 'Teacher notes';
  if (source === 'transcript') return 'Class transcript';
  return `Page ${page ?? '?'}`;
}
