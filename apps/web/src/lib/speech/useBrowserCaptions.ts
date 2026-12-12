import { useCallback, useEffect, useRef, useState } from 'react';

/** The part of the Web Speech recognition API used here (not in TypeScript's DOM types). */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<{ isFinal: boolean } & ArrayLike<{ transcript: string }>>;
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type RecognitionConstructor = new () => Recognition;

function recognitionClass(): RecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface BrowserCaptions {
  supported: boolean;
  listening: boolean;
  error: string | null;
  start: () => void;
  stop: () => void;
}

/**
 * Captions from this browser's own speech recognition, for when the school server has no Whisper.
 * In Chrome this is an online service ("Browser speech · online"). Finished phrases only; push to
 * start and stop, nothing listens in the background, nothing is saved on a server.
 */
export function useBrowserCaptions(
  onLine: (text: string) => void,
  lang = 'en-IN',
): BrowserCaptions {
  const Klass = recognitionClass();
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const wanted = useRef(false);
  const onLineRef = useRef(onLine);
  useEffect(() => {
    onLineRef.current = onLine;
  });

  const stop = useCallback(() => {
    wanted.current = false;
    recognition.current?.stop();
    setListening(false);
  }, []);
  useEffect(() => stop, [stop]);

  const start = useCallback(() => {
    if (!Klass) return;
    const r = new Klass();
    r.lang = lang;
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result?.[0]?.transcript.trim();
        if (result?.isFinal && text) onLineRef.current(text);
      }
    };
    r.onerror = (event) => {
      if (event.error !== 'no-speech') setError(`Speech recognition stopped: ${event.error}.`);
    };
    // Browsers end recognition after a pause; carry on until the student presses Stop.
    r.onend = () => {
      if (wanted.current) r.start();
    };
    recognition.current = r;
    wanted.current = true;
    setError(null);
    r.start();
    setListening(true);
  }, [Klass, lang]);

  return { supported: Klass !== null, listening, error, start, stop };
}
