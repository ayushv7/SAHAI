import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { AnswerMode, TutorProvider, TutorResult } from '@saha/shared';
import { exchangesReducer, isActive } from './exchanges';

interface Options {
  typingDelayMs: number;
  onDone: (result: TutorResult) => void;
  onStopped: () => void;
}

/** Runs questions through a tutor, streaming each answer into its exchange. */
export function useTutorSession(tutor: TutorProvider, options: Options) {
  const [exchanges, dispatch] = useReducer(exchangesReducer, []);
  const controllers = useRef(new Map<number, AbortController>());
  const nextId = useRef(1);
  const optionsRef = useRef(options);

  useEffect(() => {
    optionsRef.current = options;
  });

  useEffect(() => {
    const active = controllers.current;
    return () => {
      for (const controller of active.values()) controller.abort();
    };
  }, []);

  const run = useCallback(
    async (
      id: number,
      question: string,
      mode: AnswerMode,
      opts?: { diagramId?: string; followUpContext?: string },
    ) => {
      // One answer streams at a time; starting another stops the previous one.
      for (const [otherId, controller] of controllers.current) {
        controller.abort();
        dispatch({ type: 'stopped', id: otherId });
      }
      controllers.current.clear();
      const controller = new AbortController();
      controllers.current.set(id, controller);
      const { signal } = controller;
      try {
        const events = tutor.ask(question, {
          mode,
          signal,
          typingDelayMs: optionsRef.current.typingDelayMs,
          ...(opts?.diagramId ? { diagramId: opts.diagramId } : {}),
          ...(opts?.followUpContext ? { followUpContext: opts.followUpContext } : {}),
        });
        for await (const event of events) {
          if (event.type === 'retrieval')
            dispatch({ type: 'retrieval', id, retrieval: event.retrieval });
          if (event.type === 'token')
            dispatch({
              type: 'token',
              id,
              text: event.text,
              ...(event.origin ? { origin: event.origin } : {}),
            });
          if (event.type === 'done') {
            dispatch({ type: 'done', id, result: event.result });
            optionsRef.current.onDone(event.result);
          }
        }
      } catch (error) {
        if (!signal.aborted) dispatch({ type: 'failed', id, error });
      } finally {
        if (controllers.current.get(id) === controller) controllers.current.delete(id);
      }
    },
    [tutor],
  );

  const ask = useCallback(
    (
      question: string,
      mode: AnswerMode = 'standard',
      opts?: { diagramId?: string; followUpContext?: string },
    ) => {
      const id = nextId.current++;
      dispatch({ type: 'start', id, question, mode });
      void run(id, question, mode, opts);
    },
    [run],
  );

  const changeMode = useCallback(
    (id: number, question: string, mode: AnswerMode) => {
      dispatch({ type: 'restart', id, mode });
      void run(id, question, mode);
    },
    [run],
  );

  const stop = useCallback((id: number) => {
    controllers.current.get(id)?.abort();
    controllers.current.delete(id);
    dispatch({ type: 'stopped', id });
    optionsRef.current.onStopped();
  }, []);

  return { exchanges, ask, changeMode, stop, busy: exchanges.some(isActive) };
}
