import type { ChunkSource, ProviderStatus } from './api';

export type AnswerMode = 'standard' | 'simpler' | 'example' | 'steps';

/** Where an answer came from; shown as a badge on every answer. */
export type AnswerOrigin = 'cached' | 'local-model' | 'cloud' | 'demo';

/** Allowlisted deterministic tutoring tool actions validated on the server. */
export type TutorToolName =
  | 'search_lesson'
  | 'open_lesson_section'
  | 'explore_diagram'
  | 'simplify_explanation'
  | 'read_aloud'
  | 'generate_quiz';

export interface TutorToolAction {
  tool: TutorToolName;
  label: string;
  page?: number | null;
  chunk_id?: number | null;
  diagram_id?: string | null;
  query?: string | null;
  mode?: AnswerMode | null;
}

/** An exact span of a chapter chunk: text.slice(start, end). */
export interface Citation {
  chunkId: number;
  source: ChunkSource;
  page: number | null;
  start: number;
  end: number;
}

export interface AnswerSentence {
  text: string;
  /** Null when no passage clearly supports this sentence on its own. */
  citation: Citation | null;
}

export interface RetrievedPassage {
  chunkId: number;
  source: ChunkSource;
  page: number | null;
  text: string;
  /** BM25 score relative to the best passage, 0–1. */
  relevance: number;
  /** True when the answer cites this passage. */
  cited: boolean;
}

export interface RetrievalTrace {
  /** Passages searched. */
  searched: number;
  /** Best-matching passages, used to check and cite the answer. */
  used: RetrievedPassage[];
}

export type TutorResult =
  | {
      kind: 'answer';
      origin: AnswerOrigin;
      mode: AnswerMode;
      format: 'paragraph' | 'steps';
      sentences: AnswerSentence[];
      availableModes: AnswerMode[];
      retrieval: RetrievalTrace;
      suggestedActions?: TutorToolAction[];
    }
  | {
      kind: 'no-answer';
      /** off-topic: nothing in the chapter matches; uncovered: related text exists but no answer. */
      reason: 'off-topic' | 'uncovered';
      retrieval: RetrievalTrace;
    };

export type TutorEvent =
  | { type: 'retrieval'; retrieval: RetrievalTrace }
  | { type: 'token'; text: string; origin?: AnswerOrigin }
  | { type: 'done'; result: TutorResult };

export interface AskOptions {
  mode?: AnswerMode;
  signal?: AbortSignal;
  diagramId?: string | null;
  followUpContext?: string | null;
  /**
   * Simulated providers only: pause between streamed words, so pre-written answers appear at
   * reading pace. 0 sends the whole answer at once.
   */
  typingDelayMs?: number;
}

/** Answers questions about one chapter, grounded in its text. */
export interface TutorProvider {
  readonly status: ProviderStatus;
  /** Where this provider's answers come from, shown while an answer is still streaming. */
  readonly origin: AnswerOrigin;
  /** Streams retrieval, then answer text, then the full result. Stops when `signal` aborts. */
  ask: (question: string, options?: AskOptions) => AsyncIterable<TutorEvent>;
}
