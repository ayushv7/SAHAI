import { useCallback, useEffect, useRef, useState } from 'react';

export type AsyncState<T> =
  { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'success'; data: T };

/** Runs `load` whenever `key` changes; `reload` fetches again. */
export function useAsync<T>(load: (signal: AbortSignal) => Promise<T>, key: string) {
  const loadRef = useRef(load);
  const [result, setResult] = useState<{ key: string; state: AsyncState<T> }>({
    key,
    state: { status: 'loading' },
  });
  const [count, setCount] = useState(0);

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
        if (!controller.signal.aborted) setResult({ key, state: { status: 'error', error } });
      },
    );
    return () => {
      controller.abort();
    };
  }, [key, count]);

  const reload = useCallback(() => {
    setCount((n) => n + 1);
  }, []);

  return { state: result.key === key ? result.state : ({ status: 'loading' } as const), reload };
}
