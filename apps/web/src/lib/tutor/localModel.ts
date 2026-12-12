import type {
  AnswerOrigin,
  AnswerSentence,
  AskOptions,
  CachedAnswer,
  Chunk,
  Citation,
  ProviderStatus,
  RetrievalTrace,
  TutorAskResponse,
  TutorCitation,
  TutorEvent,
  TutorProvider,
  TutorResult,
} from '@saha/shared';
import { api, ApiRequestError } from '../api';
import { connectivity, useNetwork } from '../../stores/network';
import { CachedAnswersTutor, PASSAGES_USED } from './cachedAnswers';
import { ChunkIndex, type Hit } from './retrieval';
import { streamPieces, wait } from './stream';

function initialTrace(searched: number, hits: Hit[]): RetrievalTrace {
  const top = hits[0]?.score ?? 0;
  return {
    searched,
    used: hits.map(({ chunk, score }) => ({
      chunkId: chunk.id,
      source: chunk.source,
      page: chunk.page,
      text: chunk.text,
      relevance: top > 0 ? score / top : 0,
      cited: false,
    })),
  };
}

function mapCitation(c: TutorCitation | null): Citation | null {
  if (!c) return null;
  return {
    chunkId: c.chunk_id,
    source: c.source,
    page: c.page,
    start: c.start,
    end: c.end,
  };
}

function mapServerResponse(res: TutorAskResponse): TutorResult {
  const retrieval: RetrievalTrace = {
    searched: res.retrieval.searched,
    used: res.retrieval.used.map((p) => ({
      chunkId: p.chunk_id,
      source: p.source,
      page: p.page,
      text: p.text,
      relevance: p.relevance,
      cited: p.cited,
    })),
  };
  if (res.kind === 'no-answer') {
    return {
      kind: 'no-answer',
      reason: res.reason ?? 'uncovered',
      retrieval,
    };
  }
  const sentences: AnswerSentence[] = res.sentences.map((s) => ({
    text: s.text,
    citation: mapCitation(s.citation),
  }));
  return {
    kind: 'answer',
    origin: res.origin ?? 'cached',
    mode: res.mode,
    format: res.format,
    sentences,
    availableModes: res.available_modes,
    retrieval,
    ...(res.suggested_actions?.length ? { suggestedActions: res.suggested_actions } : {}),
  };
}

async function* streamAnswer(
  result: TutorResult,
  typingDelayMs: number,
  signal?: AbortSignal,
): AsyncGenerator<TutorEvent> {
  if (result.kind === 'answer') {
    const text = result.sentences.map((s) => s.text).join(' ');
    for (const piece of typingDelayMs > 0 ? streamPieces(text) : [text]) {
      if (typingDelayMs > 0) await wait(typingDelayMs, signal);
      if (signal?.aborted) return;
      yield { type: 'token', text: piece, origin: result.origin };
    }
  }
  if (signal?.aborted) return;
  yield { type: 'done', result };
}

/**
 * Local school-server tutor powered by Ollama (`TUTOR=ollama`).
 *
 * Pre-retrieves candidate passage IDs with browser MiniSearch for fast trace display, then asks
 * the backend which validates/retrieves passages from SQLite, generates a grounded answer via
 * Ollama, and validates every citation against the stored chapter. Falls back to browser
 * MiniSearch + cached answers only when offline or when local generation is unavailable.
 */
export class LocalModelTutor implements TutorProvider {
  readonly status: ProviderStatus;
  readonly origin: AnswerOrigin = 'local-model';
  private readonly chapterId: number;
  private readonly index: ChunkIndex;
  private readonly cachedFallback: CachedAnswersTutor;
  private readonly hasCachedAnswers: boolean;

  constructor(
    chapterId: number,
    chunks: Chunk[],
    cachedAnswers: CachedAnswer[],
    status: ProviderStatus,
  ) {
    this.chapterId = chapterId;
    this.status = status;
    this.index = new ChunkIndex(chunks);
    this.hasCachedAnswers = cachedAnswers.length > 0;
    this.cachedFallback = new CachedAnswersTutor(chunks, cachedAnswers, {
      kind: 'tutor',
      name: 'Cached answers',
      simulated: true,
    });
  }

  async *ask(question: string, options: AskOptions = {}): AsyncGenerator<TutorEvent> {
    const { mode = 'standard', signal, typingDelayMs = 0, diagramId, followUpContext } = options;
    const preHits = this.index.query(question, { limit: PASSAGES_USED });
    yield { type: 'retrieval', retrieval: initialTrace(this.index.size, preHits) };

    const { server: serverAvailable } = connectivity(useNetwork.getState());
    const inProduction = useNetwork.getState().environment === 'production';
    if (!serverAvailable) {
      if (inProduction && !this.hasCachedAnswers) {
        throw new ApiRequestError('Local AI model requires connection to the school server.', 503);
      }
      const fallback = this.cachedFallback.answer(question, mode);
      yield { type: 'retrieval', retrieval: fallback.retrieval };
      yield* streamAnswer(fallback, typingDelayMs, signal);
      return;
    }

    try {
      const response = await api.askTutor(
        this.chapterId,
        {
          question,
          mode,
          passage_ids: preHits.map((h) => h.chunk.id),
          ...(diagramId ? { diagram_id: diagramId } : {}),
          ...(followUpContext ? { follow_up_context: followUpContext } : {}),
        },
        signal,
      );
      if (signal?.aborted) return;
      const result = mapServerResponse(response);
      yield { type: 'retrieval', retrieval: result.retrieval };
      yield* streamAnswer(result, typingDelayMs, signal);
    } catch (error) {
      if (signal?.aborted) return;
      if (error instanceof ApiRequestError) {
        if (inProduction && !error.offline) throw error;
        if (error.offline || error.status >= 500) {
          const fallback = this.cachedFallback.answer(question, mode);
          if (fallback.kind === 'answer' || (error.offline && this.hasCachedAnswers)) {
            yield { type: 'retrieval', retrieval: fallback.retrieval };
            yield* streamAnswer(fallback, typingDelayMs, signal);
            return;
          }
        }
      }
      throw error;
    }
  }
}
