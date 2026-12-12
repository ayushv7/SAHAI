import { useCallback, useEffect, useRef, useState } from 'react';

export type AsyncState<T> =
  { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'success'; data: T };

interface Keyed<T> {
  key: string;
  state: AsyncState<T>;
}

export interface AsyncResult<T> {
  state: AsyncState<T>;
  /** Show the loading state and fetch again. */
  reload: () => void;
  /** Fetch again in the background, keeping the current data on screen. */
  refresh: () => void;
}

/**
 * Runs `load` whenever `key` changes. The loader is read through a ref, so callers may pass an
 * inline function; anything it depends on must be part of `key`.
 */
export function useAsync<T>(
  load: (signal: AbortSignal) => Promise<T>,
  key: string,
): AsyncResult<T> {
  const loadRef = useRef(load);
  const [result, setResult] = useState<Keyed<T>>({ key, state: { status: 'loading' } });
  const [request, setRequest] = useState({ count: 0, silent: false });

  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    const controller = new AbortController();
    loadRef.current(controller.signal).then(
      (data) => {
        setResult({ key, state: { status: 'success', data } });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setResult((previous) =>
          // A failed background refresh keeps the data already on screen.
          request.silent && previous.key === key && previous.state.status === 'success'
            ? previous
            : { key, state: { status: 'error', error } },
        );
      },
    );
    return () => {
      controller.abort();
    };
  }, [key, request]);

  const reload = useCallback(() => {
    setResult({ key, state: { status: 'loading' } });
    setRequest(({ count }) => ({ count: count + 1, silent: false }));
  }, [key]);

  const refresh = useCallback(() => {
    setRequest(({ count }) => ({ count: count + 1, silent: true }));
  }, []);

  const state: AsyncState<T> = result.key === key ? result.state : { status: 'loading' };
  return { state, reload, refresh };
}
