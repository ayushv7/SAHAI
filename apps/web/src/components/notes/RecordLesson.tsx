import { useCallback, useId, useState } from 'react';
import { Link } from 'react-router';
import { Mic, Square } from 'lucide-react';
import type { TranscriptLine } from '@saha/shared';
import { useMicrophone, type UploadChunk } from '@saha/ui/microphone';
import { api, errorMessage } from '../../lib/api';
import { useBrowserCaptions } from '../../lib/speech/useBrowserCaptions';
import { useAsync } from '../../lib/useAsync';
import { useAnnouncer } from '../../stores/announcer';
import { M3Checkbox } from '../../design-system/material3/components';
import { SignView } from '../sign/SignView';
import { ErrorState, Loading } from '../Status';

/** Finished lines with signs beside them; shared by both ways of recording. */
function LiveTranscript({ lines, ended }: { lines: TranscriptLine[]; ended: boolean }) {
  const id = useId();
  const [signs, setSigns] = useState(false);
  return (
    <div className="classroom-live">
      <div>
        <h3 id={`${id}-t`}>Transcript</h3>
        {lines.length === 0 ? (
          <p>Lines appear here as the teacher speaks.</p>
        ) : (
          <ol className="captions__history" aria-labelledby={`${id}-t`}>
            {lines.map((l) => (
              <li key={l.seq}>{l.text}</li>
            ))}
          </ol>
        )}
        <M3Checkbox
          checked={signs}
          label="Show signs beside the transcript (experimental)"
          onChange={setSigns}
        />
      </div>
      {signs && <SignView lines={lines} ended={ended} />}
    </div>
  );
}

/** The school server's Whisper: the transcript is saved privately and can become notes. */
function ServerRecording({ canNote }: { canNote: boolean }) {
  const announce = useAnnouncer((s) => s.announce);
  const [recordingId, setRecordingId] = useState<number | null>(null);
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [notes, setNotes] = useState<'idle' | 'working' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);

  const upload = useCallback<UploadChunk>(
    async (blob, { filename }) => {
      if (recordingId === null) return { lines: [] };
      const added = await api.recordingAudio(recordingId, blob, filename);
      setLines((old) => [
        ...old,
        ...added.map((c, i) => ({ seq: old.length + i + 1, text: c.text, offset_ms: 0 })),
      ]);
      return { lines: added };
    },
    [recordingId],
  );
  const mic = useMicrophone(upload, false);
  const recording = mic.state === 'recording' || mic.state === 'requesting';

  const start = async () => {
    setError(null);
    try {
      const rec = await api.startRecording();
      setRecordingId(rec.id);
      setLines([]);
      setNotes('idle');
      // The first chunk is sent seconds later, after the new id has rendered into `upload`.
      await mic.start();
      announce('Recording started.');
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };
  const makeNotes = async () => {
    if (recordingId === null) return;
    setNotes('working');
    try {
      await api.recordingNotes(recordingId);
      setNotes('done');
      announce('Notes are ready.');
    } catch (cause) {
      setNotes('idle');
      setError(errorMessage(cause));
    }
  };

  return (
    <>
      <p className="field__hint">
        Local Whisper on the school server · captions arrive in short chunks.
      </p>
      {recording ? (
        <>
          <p className="record-lesson__live" role="status">
            <span aria-hidden="true">●</span> Recording · {lines.length} line(s) so far
          </p>
          <button
            type="button"
            className="button"
            onClick={() => {
              void mic.stop().then(() => {
                announce('Recording stopped.');
              });
            }}
          >
            <Square size={18} aria-hidden="true" /> Stop recording
          </button>
        </>
      ) : (
        <button
          type="button"
          className="button"
          onClick={() => void start()}
          disabled={!mic.supported}
        >
          <Mic size={18} aria-hidden="true" /> Start recording
        </button>
      )}
      {!mic.supported && (
        <p className="field__hint">This browser cannot use the microphone on this connection.</p>
      )}
      {(error ?? mic.error) && (
        <p className="field__error" role="alert">
          {error ?? mic.error}
        </p>
      )}
      {(recording || lines.length > 0) && <LiveTranscript lines={lines} ended={!recording} />}
      {!recording && recordingId !== null && lines.length > 0 && (
        <p>
          <Link to={`/learn/${recordingId}`}>Open the saved transcript</Link>
          {canNote && notes !== 'done' && (
            <>
              {' '}
              <button
                type="button"
                className="button button--secondary"
                disabled={notes === 'working'}
                onClick={() => void makeNotes()}
              >
                {notes === 'working' ? 'Making notes…' : 'Make notes with the local AI'}
              </button>
            </>
          )}
          {notes === 'done' && ' · Notes are ready on the transcript page.'}
        </p>
      )}
    </>
  );
}

/** This browser's own recognition, when the server has no Whisper. Nothing is saved. */
function BrowserRecording() {
  const announce = useAnnouncer((s) => s.announce);
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const captions = useBrowserCaptions((text) => {
    setLines((old) => [...old, { seq: old.length + 1, text, offset_ms: 0 }]);
  });
  if (!captions.supported) {
    return (
      <p>
        The school server has no speech recognition set up, and this browser has none either. Ask
        your teacher to turn on local Whisper (SPEECH=whisper).
      </p>
    );
  }
  return (
    <>
      <p className="field__hint">
        Browser speech · online: the school server has no Whisper, so this browser’s own speech
        recognition is used. In Chrome it sends the sound to an online service. The transcript stays
        on this page only.
      </p>
      {captions.listening ? (
        <>
          <p className="record-lesson__live" role="status">
            <span aria-hidden="true">●</span> Listening · {lines.length} line(s) so far
          </p>
          <button
            type="button"
            className="button"
            onClick={() => {
              captions.stop();
              announce('Listening stopped.');
            }}
          >
            <Square size={18} aria-hidden="true" /> Stop listening
          </button>
        </>
      ) : (
        <button
          type="button"
          className="button"
          onClick={() => {
            setLines([]);
            captions.start();
            announce('Listening started.');
          }}
        >
          <Mic size={18} aria-hidden="true" /> Start listening
        </button>
      )}
      {captions.error && (
        <p className="field__error" role="alert">
          {captions.error}
        </p>
      )}
      {(captions.listening || lines.length > 0) && (
        <LiveTranscript lines={lines} ended={!captions.listening} />
      )}
    </>
  );
}

/**
 * "Record this lesson": push to start and stop. The school server's Whisper when it has one,
 * otherwise this browser's speech recognition (labelled). Never listens in the background.
 */
export function RecordLesson() {
  const id = useId();
  const options = useAsync((signal) => api.recordingOptions(signal), 'recording-options');

  if (options.state.status === 'loading') return <Loading label="Checking recording…" />;
  if (options.state.status === 'error')
    return (
      <ErrorState
        title="Could not check whether recording is allowed."
        error={options.state.error}
        onRetry={options.reload}
      />
    );
  const { allowed, whisper, notes } = options.state.data;
  return (
    <section aria-labelledby={`${id}-rec`} className="record-lesson">
      <h2 id={`${id}-rec`}>Record this lesson</h2>
      {!allowed ? (
        <p>Your teacher has turned off recording.</p>
      ) : (
        <>
          <p>
            <strong>Ask your teacher before recording.</strong> Speech becomes text as the teacher
            talks; the sound itself is not kept.
          </p>
          {whisper ? <ServerRecording canNote={notes} /> : <BrowserRecording />}
        </>
      )}
    </section>
  );
}
