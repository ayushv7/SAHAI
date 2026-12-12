import type { Chunk } from '@saha/shared';

export interface ChapterSection {
  label: string;
  chunks: Chunk[];
}

/** Reading chunks (PDF pages, then teacher notes) grouped under a heading each. */
export function chapterSections(chunks: Chunk[]): ChapterSection[] {
  const sections: ChapterSection[] = [];
  for (const chunk of chunks) {
    if (chunk.source === 'transcript') continue;
    const label = chunk.source === 'notes' ? 'Teacher notes' : `Page ${chunk.page ?? '?'}`;
    const last = sections.at(-1);
    if (last?.label === label) last.chunks.push(chunk);
    else sections.push({ label, chunks: [chunk] });
  }
  return sections;
}

export const chunkAnchor = (chunk: Pick<Chunk, 'id'>) => `passage-${chunk.id}`;
