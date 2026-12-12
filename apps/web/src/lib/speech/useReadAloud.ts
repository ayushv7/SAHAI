import { useEffect, useMemo, useReducer, useRef } from 'react';
import { useSettings } from '../../stores/settings';
import { browserSpeechEngine, type SpeechEngine } from './engine';
import { initialReader, readerReducer, type ReaderAction, type ReaderState } from './reader';

let sharedEngine: SpeechEngine | null = null;
let speechCounter = 0;
const speechListeners = new Set<(token: number) => void>();

export function subscribeSpeechChange(listener: (token: number) => void): () => void {
  speechListeners.add(listener);
  return () => {
    speechListeners.delete(listener);
  };
}

export function getSpeechEngine(): SpeechEngine {
  if (sharedEngine) return sharedEngine;
  const raw = browserSpeechEngine();
  const notify = () => {
    speechCounter += 1;
    for (const listener of speechListeners) listener(speechCounter);
    return speechCounter;
  };
  sharedEngine = {
    get supported() {
      return raw.supported;
    },
    voices: () => raw.voices(),
    onVoicesChanged: (listener) => raw.onVoicesChanged(listener),
    speak: (text, options) => {
      notify();
      raw.speak(text, options);
    },
    pause: () => {
      raw.pause();
    },
    resume: () => {
      raw.resume();
    },
    cancel: () => {
      notify();
      raw.cancel();
    },
  };
  return sharedEngine;
}

export interface ReadAloud {
  state: ReaderState;
  supported: boolean;
  dispatch: (action: ReaderAction) => void;
}

/** Reads `sections` aloud in order with the user's rate and voice. */
export function useReadAloud(sections: string[], engine = getSpeechEngine()): ReadAloud {
  const [state, dispatch] = useReducer(readerReducer, sections.length, initialReader);
  const rate = useSettings((s) => s.speechRate);
  const voiceURI = useSettings((s) => s.voiceURI);
  const sectionsKey = sections.join('\u0000');
  const sectionsRef = useRef(sections);

  useEffect(() => {
    sectionsRef.current = sections;
  });

  useEffect(() => {
    dispatch({ type: 'resize', count: sectionsRef.current.length });
  }, [sectionsKey]);

  // Start speaking whenever the section being played changes (or playback starts).
  const { status, index } = state;
  const playing = status !== 'idle';
  useEffect(() => {
    if (!playing || index === null) return;
    const text = sectionsRef.current[index];
    if (text === undefined) return;
    engine.speak(text, {
      rate,
      voiceURI,
      onEnd: () => {
        dispatch({ type: 'ended' });
      },
      onError: (message) => {
        dispatch({ type: 'error', message });
      },
    });
  }, [engine, playing, index, rate, voiceURI]);

  useEffect(() => {
    if (status === 'paused') engine.pause();
    if (status === 'playing') engine.resume();
    if (status === 'idle') engine.cancel();
  }, [engine, status]);

  useEffect(
    () => () => {
      engine.cancel();
    },
    [engine],
  );

  return useMemo(() => ({ state, supported: engine.supported, dispatch }), [state, engine]);
}
