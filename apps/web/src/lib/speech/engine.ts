/** Text to speech behind an interface, so a local engine can replace the browser's later. */

export interface SpeakOptions {
  rate: number;
  voiceURI: string | null;
  onEnd: () => void;
  onError: (message: string) => void;
  /** Called with the [start, end) offsets of each word as it is spoken, where the voice reports it. */
  onWord?: (start: number, end: number) => void;
}

/** Length of the word starting at `index`; some browsers omit charLength on boundary events. */
export function wordEnd(text: string, index: number): number {
  const match = /^\S+/.exec(text.slice(index));
  return index + (match ? match[0].length : 0);
}

export interface VoiceOption {
  uri: string;
  label: string;
}

export interface SpeechEngine {
  readonly supported: boolean;
  voices: () => VoiceOption[];
  /** Calls `listener` when the voice list changes (browsers load voices asynchronously). */
  onVoicesChanged: (listener: () => void) => () => void;
  speak: (text: string, options: SpeakOptions) => void;
  pause: () => void;
  resume: () => void;
  cancel: () => void;
}

const unsupported: SpeechEngine = {
  supported: false,
  voices: () => [],
  onVoicesChanged: () => () => undefined,
  speak: (_text, options) => {
    options.onError('This browser cannot read text aloud.');
  },
  pause: () => undefined,
  resume: () => undefined,
  cancel: () => undefined,
};

/** Wraps window.speechSynthesis (Web Speech API). Works offline with on-device voices. */
export function browserSpeechEngine(win: Window = window): SpeechEngine {
  if (!('speechSynthesis' in win)) return unsupported;
  const synth = win.speechSynthesis;
  const findVoice = (uri: string | null) =>
    uri ? synth.getVoices().find((v) => v.voiceURI === uri) : undefined;

  return {
    supported: true,
    voices: () =>
      synth.getVoices().map((v) => ({ uri: v.voiceURI, label: `${v.name} (${v.lang})` })),
    onVoicesChanged: (listener) => {
      synth.addEventListener('voiceschanged', listener);
      return () => {
        synth.removeEventListener('voiceschanged', listener);
      };
    },
    speak: (text, { rate, voiceURI, onEnd, onError, onWord }) => {
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = rate;
      const voice = findVoice(voiceURI);
      if (voice) utterance.voice = voice;
      utterance.onend = onEnd;
      if (onWord) {
        utterance.onboundary = (event) => {
          if (event.name !== 'word') return;
          const end = event.charLength
            ? event.charIndex + event.charLength
            : wordEnd(text, event.charIndex);
          onWord(event.charIndex, end);
        };
      }
      utterance.onerror = (event) => {
        // cancel() during playback reports "interrupted"/"canceled"; that is not a failure.
        if (event.error === 'interrupted' || event.error === 'canceled') return;
        onError(`Read aloud stopped: ${event.error}.`);
      };
      synth.speak(utterance);
    },
    pause: () => {
      synth.pause();
    },
    resume: () => {
      synth.resume();
    },
    cancel: () => {
      synth.cancel();
    },
  };
}
