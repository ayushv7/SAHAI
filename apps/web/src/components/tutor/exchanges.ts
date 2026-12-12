import type { AnswerMode, AnswerOrigin, RetrievalTrace, TutorResult } from '@saha/shared';

export type ExchangeStatus = 'searching' | 'streaming' | 'done' | 'stopped' | 'failed';

export interface Exchange {
  id: number;
  question: string;
  mode: AnswerMode;
  status: ExchangeStatus;
  origin: AnswerOrigin | null;
  retrieval: RetrievalTrace | null;
  /** Text received so far while streaming. */
  streamed: string;
  result: TutorResult | null;
  /** Modes this answer offers; kept while a new mode streams so its buttons stay put. */
  modes: AnswerMode[];
  error: unknown;
}

export type ExchangeAction =
  | { type: 'start'; id: number; question: string; mode: AnswerMode }
  | { type: 'restart'; id: number; mode: AnswerMode }
  | { type: 'retrieval'; id: number; retrieval: RetrievalTrace }
  | { type: 'token'; id: number; text: string; origin?: AnswerOrigin }
  | { type: 'done'; id: number; result: TutorResult }
  | { type: 'stopped'; id: number }
  | { type: 'failed'; id: number; error: unknown };

const fresh = { origin: null, retrieval: null, streamed: '', result: null, error: null } as const;

/** Newest exchange first. */
export function exchangesReducer(state: Exchange[], action: ExchangeAction): Exchange[] {
  if (action.type === 'start') {
    const { id, question, mode } = action;
    return [{ id, question, mode, status: 'searching', modes: [], ...fresh }, ...state];
  }
  return state.map((e) => {
    if (e.id !== action.id) return e;
    switch (action.type) {
      case 'restart':
        return { ...e, ...fresh, mode: action.mode, status: 'searching' };
      case 'retrieval':
        return { ...e, retrieval: action.retrieval };
      case 'token':
        return {
          ...e,
          status: 'streaming',
          origin: action.origin ?? e.origin,
          streamed: e.streamed + action.text,
        };
      case 'done':
        return {
          ...e,
          status: 'done',
          origin: action.result.kind === 'answer' ? action.result.origin : e.origin,
          result: action.result,
          modes: action.result.kind === 'answer' ? action.result.availableModes : [],
        };
      case 'stopped':
        return e.status === 'searching' || e.status === 'streaming'
          ? { ...e, status: 'stopped' }
          : e;
      case 'failed':
        return { ...e, status: 'failed', error: action.error };
    }
  });
}

export const isActive = (e: Exchange) => e.status === 'searching' || e.status === 'streaming';
