import MiniSearch from 'minisearch';
import type { Chunk } from '@saha/shared';
import { processTerm } from './terms';

export interface Hit {
  chunk: Chunk;
  score: number;
}

/** BM25 keyword search over a chapter's chunks (PDF, notes and class transcripts). */
export class ChunkIndex {
  readonly size: number;
  private readonly search: MiniSearch<Chunk>;
  private readonly byId: Map<number, Chunk>;

  constructor(chunks: Chunk[]) {
    this.size = chunks.length;
    this.byId = new Map(chunks.map((c) => [c.id, c]));
    this.search = new MiniSearch<Chunk>({
      fields: ['text'],
      processTerm,
      searchOptions: {
        prefix: (term) => term.length > 4,
        fuzzy: (term) => (term.length > 5 ? 0.2 : 0),
      },
    });
    this.search.addAll(chunks);
  }

  query(question: string, options: { limit?: number; pages?: number[] } = {}): Hit[] {
    const { limit = 3, pages } = options;
    const hits: Hit[] = [];
    for (const result of this.search.search(question)) {
      const chunk = this.byId.get(Number(result.id));
      if (!chunk) continue;
      if (pages && (chunk.page === null || !pages.includes(chunk.page))) continue;
      hits.push({ chunk, score: result.score });
      if (hits.length === limit) break;
    }
    return hits;
  }
}
