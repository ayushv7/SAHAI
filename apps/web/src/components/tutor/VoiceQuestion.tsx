import { useEffect, useRef, useState } from 'react';

/** The part of the Web Speech recognition API used here (not in TypeScript's DOM types). */
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  abort: () => void;
}
type RecognitionConstructor = new () => Recognition;

function recognitionClass(): RecognitionConstructor | null {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Ask by voice. In Chrome, speech recognition is an online Google service, so this is offered
 * only with internet (ALO decides) and labelled "Cloud · online". Typing always works.
 */
export function VoiceQuestion({ onText }: { onText: (text: string) => void }) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognition = useRef<Recognition | null>(null);

  useEffect(
    () => () => {
      recognition.current?.abort();
    },
    [],
  );

  const Klass = recognitionClass();
  if (!Klass) return null;

  const start = () => {
    setError(null);
    const r = new Klass();
    r.lang = 'en-IN';
    r.interimResults = false;
    r.onresult = (event) => {
      const text = event.results[0]?.[0]?.transcript.trim() ?? '';
      if (text) onText(text);
    };
    r.onerror = (event) => {
      setError(
        event.error === 'not-allowed'
          ? 'Microphone permission was refused. Type your question instead.'
          : 'Could not hear a question. Type it instead.',
      );
    };
    r.onend = () => {
      setListening(false);
    };
    recognition.current = r;
    setListening(true);
    r.start();
  };

  return (
    <div className="voice-question">
      <button
        type="button"
        className="button button--secondary"
        aria-pressed={listening}
        onClick={() => {
          if (listening) recognition.current?.abort();
          else start();
        }}
      >
        {listening ? 'Listening… press to stop' : 'Ask by voice'}
      </button>{' '}
      <span className="badge badge--origin">Cloud · online</span>
      <span className="field__hint"> Your voice is sent to the browser’s speech service.</span>
      {error && <p className="field__error">{error}</p>}
    </div>
  );
}
