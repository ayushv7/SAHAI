import { useId } from 'react';
import { Mic, MicOff } from 'lucide-react';
import { SpeechBadge, type SpeechOrigin } from '@saha/ui/SpeechBadge';
import { useMicrophone, type MicState } from '../lib/useMicrophone';

const STATE_LABEL: Record<MicState, string> = {
  idle: 'Microphone ready',
  requesting: 'Asking for microphone permission…',
  recording: 'Recording live audio',
  stopping: 'Finishing the last audio chunk…',
  denied: 'Microphone permission denied',
  error: 'Microphone error',
};

interface SpeechCaptureProps {
  sessionId: number;
  ended: boolean;
  origin: SpeechOrigin;
}

/** Shows the active speech recognition provider and, for Local Whisper, captures teacher mic audio. */
export function SpeechCapture({ sessionId, ended, origin }: SpeechCaptureProps) {
  const id = useId();
  const mic = useMicrophone(sessionId, ended);
  const recording = mic.state === 'recording' || mic.state === 'stopping';

  return (
    <section className="speech-panel" aria-labelledby={`${id}-title`}>
      <div className="speech-panel__header">
        <h2 id={`${id}-title`}>Speech recognition</h2>
        {origin === 'local-whisper' && (
          <span
            className={mic.state === 'recording' ? 'badge badge--live' : 'badge badge--muted'}
            role="status"
          >
            {mic.state === 'recording' && <span className="live-dot" aria-hidden="true" />}
            {STATE_LABEL[mic.state]}
          </span>
        )}
      </div>

      <SpeechBadge origin={origin} />

      {origin === 'local-whisper' && !ended && (
        <>
          <div className="button-row speech-panel__controls">
            {!recording ? (
              <button
                type="button"
                className="button"
                disabled={!mic.supported || mic.state === 'requesting'}
                onClick={() => {
                  void mic.start();
                }}
              >
                <Mic size={18} aria-hidden="true" />{' '}
                {mic.state === 'requesting' ? 'Allowing mic…' : 'Start microphone'}
              </button>
            ) : (
              <button
                type="button"
                className="button button--warning"
                disabled={mic.state === 'stopping'}
                onClick={() => {
                  void mic.stop();
                }}
              >
                <MicOff size={18} aria-hidden="true" />{' '}
                {mic.state === 'stopping' ? 'Stopping…' : 'Stop microphone'}
              </button>
            )}
            {recording && (
              <span className="speech-meter" aria-hidden="true">
                <span
                  className="speech-meter__fill"
                  style={{ width: `${Math.round(mic.level * 100)}%` }}
                />
              </span>
            )}
            <span className="record-list__meta" role="status">
              {mic.processing
                ? 'Transcribing audio…'
                : mic.chunksSent > 0
                  ? `${mic.chunksSent} audio chunks processed · ${mic.linesCreated} lines added`
                  : 'Speak normally; chunks upload every 3 seconds.'}
            </span>
          </div>

          <label className="speech-optin" htmlFor={`${id}-retain`}>
            <input
              id={`${id}-retain`}
              type="checkbox"
              checked={mic.retainAudio}
              onChange={(e) => {
                mic.setRetainAudio(e.target.checked);
              }}
            />
            Save raw audio clips on the school server (off by default)
          </label>
          <p className="field__hint">
            Audio is processed in memory and discarded after transcription unless you turn this on.
          </p>

          {!mic.supported && (
            <p className="field__error" role="alert">
              Microphone capture requires a supported browser over HTTPS or localhost.
            </p>
          )}
          {mic.error && (
            <p className="field__error" role="alert">
              {mic.error}
            </p>
          )}
        </>
      )}
    </section>
  );
}
