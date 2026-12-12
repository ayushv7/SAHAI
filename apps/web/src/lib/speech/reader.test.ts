import { describe, expect, it } from 'vitest';
import { initialReader, readerReducer, type ReaderAction, type ReaderState } from './reader';

const run = (state: ReaderState, ...actions: ReaderAction[]) =>
  actions.reduce(readerReducer, state);

describe('readerReducer', () => {
  it('plays from the first section and advances when each one ends', () => {
    const state = run(initialReader(3), { type: 'play' }, { type: 'ended' });
    expect(state).toMatchObject({ status: 'playing', index: 1 });
  });

  it('stops after the last section', () => {
    const state = run(initialReader(2), { type: 'play' }, { type: 'ended' }, { type: 'ended' });
    expect(state).toMatchObject({ status: 'idle', index: null });
  });

  it('pauses and resumes only from the matching state', () => {
    expect(run(initialReader(2), { type: 'pause' }).status).toBe('idle');
    const paused = run(initialReader(2), { type: 'play' }, { type: 'pause' });
    expect(paused.status).toBe('paused');
    expect(run(paused, { type: 'resume' }).status).toBe('playing');
  });

  it('moves between sections within bounds and keeps playing after a skip', () => {
    const paused = run(initialReader(3), { type: 'play' }, { type: 'pause' });
    expect(run(paused, { type: 'next' })).toMatchObject({ index: 1, status: 'playing' });
    expect(run(paused, { type: 'previous' }).index).toBe(0);
    expect(run(paused, { type: 'next' }, { type: 'next' }, { type: 'next' }).index).toBe(2);
  });

  it('records errors and stops', () => {
    const state = run(initialReader(2), { type: 'play' }, { type: 'error', message: 'No voice' });
    expect(state).toMatchObject({ status: 'idle', error: 'No voice' });
    expect(run(state, { type: 'play' }).error).toBeNull();
  });

  it('ignores playback with nothing to read and resets on resize', () => {
    expect(run(initialReader(0), { type: 'play' }).status).toBe('idle');
    const playing = run(initialReader(2), { type: 'play' });
    expect(run(playing, { type: 'resize', count: 5 })).toEqual(initialReader(5));
  });
});
