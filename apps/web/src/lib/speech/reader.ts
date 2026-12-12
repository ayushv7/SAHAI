/** State machine for reading a list of sections aloud, one after another. */

export type ReaderStatus = 'idle' | 'playing' | 'paused';

export interface ReaderState {
  status: ReaderStatus;
  /** Section being read, or the next one to read; null before anything was played. */
  index: number | null;
  count: number;
  error: string | null;
}

export type ReaderAction =
  | { type: 'play'; index?: number }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'stop' }
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'ended' }
  | { type: 'error'; message: string }
  | { type: 'resize'; count: number };

export const initialReader = (count: number): ReaderState => ({
  status: 'idle',
  index: null,
  count,
  error: null,
});

const clamp = (index: number, count: number) => Math.min(Math.max(index, 0), count - 1);

export function readerReducer(state: ReaderState, action: ReaderAction): ReaderState {
  if (state.count === 0 && action.type !== 'resize') return state;
  const current = state.index ?? 0;
  switch (action.type) {
    case 'play':
      return {
        ...state,
        status: 'playing',
        index: clamp(action.index ?? current, state.count),
        error: null,
      };
    case 'pause':
      return state.status === 'playing' ? { ...state, status: 'paused' } : state;
    case 'resume':
      return state.status === 'paused' ? { ...state, status: 'playing' } : state;
    case 'stop':
      return { ...state, status: 'idle' };
    case 'next':
    case 'previous': {
      const index = clamp(current + (action.type === 'next' ? 1 : -1), state.count);
      // Moving while paused starts the new section, which is what listeners expect.
      return { ...state, index, status: state.status === 'idle' ? 'idle' : 'playing' };
    }
    case 'ended':
      return current + 1 < state.count
        ? { ...state, index: current + 1 }
        : { ...state, status: 'idle', index: null };
    case 'error':
      return { ...state, status: 'idle', error: action.message };
    case 'resize':
      return initialReader(action.count);
  }
}
