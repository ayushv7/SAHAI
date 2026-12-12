import { useCallback, useEffect, useRef, useState } from 'react';
import { concatFloat32, downsampleTo16k, encodeWav16k, rmsLevel } from './wavEncoder';

/** Uploads one WAV chunk; resolves with the caption lines it produced. */
export type UploadChunk = (
  blob: Blob,
  options: { offsetMs: number; retainAudio: boolean; filename: string },
) => Promise<{ lines: readonly unknown[] }>;

/** Errors from either app's API client carry an HTTP status (and maybe Retry-After seconds). */
function httpStatus(cause: unknown): number | null {
  return typeof cause === 'object' &&
    cause !== null &&
    'status' in cause &&
    typeof cause.status === 'number'
    ? cause.status
    : null;
}
function retryAfterSeconds(cause: unknown): number | null {
  return typeof cause === 'object' &&
    cause !== null &&
    'retryAfter' in cause &&
    typeof cause.retryAfter === 'number'
    ? cause.retryAfter
    : null;
}
function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'Something went wrong.';
}

export type MicState = 'idle' | 'requesting' | 'recording' | 'stopping' | 'denied' | 'error';

const CHUNK_INTERVAL_MS = 3000;
const MIN_FLUSH_SAMPLES = 1600; // 0.1 s at 16 kHz

const WORKLET_CODE = `
class SahaPcmCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (ch && ch.length) {
      const copy = new Float32Array(ch);
      this.port.postMessage(copy, [copy.buffer]);
    }
    return true;
  }
}
registerProcessor('saha-pcm-capture', SahaPcmCapture);
`;

function audioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** At runtime on plain HTTP LAN origins, `navigator.mediaDevices` is undefined even though DOM types mark it required. */
function mediaDevices(): MediaDevices | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
}

function classifyMediaError(cause: unknown): { state: MicState; message: string } {
  if (cause instanceof DOMException) {
    if (cause.name === 'NotAllowedError' || cause.name === 'PermissionDeniedError') {
      return {
        state: 'denied',
        message:
          'Microphone permission was denied. Allow microphone access in your browser settings and try again.',
      };
    }
    if (cause.name === 'NotFoundError' || cause.name === 'DevicesNotFoundError') {
      return { state: 'error', message: 'No microphone was found on this device.' };
    }
    if (cause.name === 'NotReadableError') {
      return {
        state: 'error',
        message: 'Could not read from the microphone. Check if another app is using it.',
      };
    }
  }
  return { state: 'error', message: errorMessage(cause) };
}

export interface MicrophoneControls {
  supported: boolean;
  state: MicState;
  level: number;
  chunksSent: number;
  linesCreated: number;
  processing: boolean;
  retainAudio: boolean;
  setRetainAudio: (value: boolean) => void;
  error: string | null;
  start: () => Promise<void>;
  stop: () => Promise<void>;
}

/**
 * Captures teacher microphone audio as self-contained 16 kHz mono WAV chunks (via AudioWorklet,
 * with MediaRecorder segment fallback) and uploads them sequentially for local Whisper captions.
 */
export function useMicrophone(upload: UploadChunk, sessionEnded: boolean): MicrophoneControls {
  const uploadRef = useRef(upload);
  useEffect(() => {
    uploadRef.current = upload;
  });
  const [state, setState] = useState<MicState>('idle');
  const [level, setLevel] = useState(0);
  const [chunksSent, setChunksSent] = useState(0);
  const [linesCreated, setLinesCreated] = useState(0);
  const [processing, setProcessing] = useState(false);
  const [retainAudio, setRetainAudio] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const retainRef = useRef(retainAudio);
  useEffect(() => {
    retainRef.current = retainAudio;
  }, [retainAudio]);

  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const nodeRef = useRef<AudioNode | null>(null);
  const timerRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Float32Array[]>([]);
  const chunkStartRef = useRef<number>(0);
  const sessionStartRef = useRef<number>(0);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const inFlightRef = useRef(0);
  const activeRef = useRef(false);

  const supported =
    mediaDevices() !== undefined &&
    (audioContextConstructor() !== null || typeof MediaRecorder !== 'undefined');

  const releaseMedia = useCallback(async () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // Ignore already-stopped recorder
      }
    }
    try {
      nodeRef.current?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    nodeRef.current = null;
    streamRef.current?.getTracks().forEach((track) => {
      track.stop();
    });
    streamRef.current = null;
    const ctx = ctxRef.current;
    ctxRef.current = null;
    if (ctx && ctx.state !== 'closed') {
      await ctx.close().catch(() => undefined);
    }
  }, []);

  const enqueueUpload = useCallback(
    (blob: Blob, offsetMs: number, filename: string) => {
      const retain = retainRef.current;
      inFlightRef.current += 1;
      setProcessing(true);

      const uploadOnce = async () => {
        try {
          const result = await uploadRef.current(blob, {
            offsetMs,
            retainAudio: retain,
            filename,
          });
          setChunksSent((n) => n + 1);
          if (result.lines.length > 0) setLinesCreated((n) => n + result.lines.length);
          setError(null);
        } catch (err) {
          if (httpStatus(err) === 429) {
            const waitMs = Math.max(500, (retryAfterSeconds(err) ?? 2) * 1000);
            await new Promise((resolve) => window.setTimeout(resolve, waitMs));
            const retry = await uploadRef.current(blob, {
              offsetMs,
              retainAudio: retain,
              filename,
            });
            setChunksSent((n) => n + 1);
            if (retry.lines.length > 0) setLinesCreated((n) => n + retry.lines.length);
            setError(null);
            return;
          }
          throw err;
        }
      };

      queueRef.current = queueRef.current
        .then(uploadOnce)
        .catch((err: unknown) => {
          setError(errorMessage(err));
          const code = httpStatus(err);
          if (code === 404 || code === 409 || code === 403) {
            activeRef.current = false;
            void releaseMedia().then(() => {
              setState('error');
              setLevel(0);
            });
          }
        })
        .finally(() => {
          inFlightRef.current = Math.max(0, inFlightRef.current - 1);
          if (inFlightRef.current === 0) setProcessing(false);
        });
    },
    [releaseMedia],
  );

  const flushPcm = useCallback(
    (forceMinSamples: number) => {
      const ctx = ctxRef.current;
      const buffered = chunksRef.current;
      if (!ctx || buffered.length === 0) return;
      chunksRef.current = [];
      const offsetMs = Math.max(0, Math.round(chunkStartRef.current - sessionStartRef.current));
      chunkStartRef.current = performance.now();
      const merged = concatFloat32(buffered);
      const downsampled = downsampleTo16k(merged, ctx.sampleRate);
      if (downsampled.length < forceMinSamples) return;
      const wav = encodeWav16k(downsampled);
      enqueueUpload(wav, offsetMs, 'chunk.wav');
    },
    [enqueueUpload],
  );

  const stop = useCallback(async () => {
    if (!activeRef.current && state !== 'recording' && state !== 'requesting') return;
    activeRef.current = false;
    setState('stopping');
    flushPcm(MIN_FLUSH_SAMPLES);
    await releaseMedia();
    setLevel(0);
    await queueRef.current;
    setState((prev) => (prev === 'error' || prev === 'denied' ? prev : 'idle'));
  }, [flushPcm, releaseMedia, state]);

  const start = useCallback(async () => {
    if (activeRef.current) return;
    const devices = mediaDevices();
    if (!devices) {
      setState('error');
      setError('Microphone capture requires a supported browser over HTTPS or localhost.');
      return;
    }
    setError(null);
    setState('requesting');

    let stream: MediaStream;
    try {
      stream = await devices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (cause) {
      const mapped = classifyMediaError(cause);
      setState(mapped.state);
      setError(mapped.message);
      return;
    }

    streamRef.current = stream;
    if (sessionStartRef.current === 0) sessionStartRef.current = performance.now();
    chunkStartRef.current = performance.now();
    chunksRef.current = [];

    const Ctx = audioContextConstructor();
    if (Ctx && typeof AudioWorkletNode !== 'undefined') {
      try {
        const ctx = new Ctx();
        ctxRef.current = ctx;
        if (ctx.state === 'suspended') await ctx.resume();
        const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        try {
          await ctx.audioWorklet.addModule(url);
        } finally {
          URL.revokeObjectURL(url);
        }
        const source = ctx.createMediaStreamSource(stream);
        const worklet = new AudioWorkletNode(ctx, 'saha-pcm-capture');
        const silent = ctx.createGain();
        silent.gain.value = 0;
        worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
          if (!activeRef.current) return;
          chunksRef.current.push(event.data);
          setLevel(rmsLevel(event.data));
        };
        source.connect(worklet);
        worklet.connect(silent);
        silent.connect(ctx.destination);
        nodeRef.current = worklet;
        activeRef.current = true;
        setState('recording');
        timerRef.current = window.setInterval(() => {
          flushPcm(MIN_FLUSH_SAMPLES);
        }, CHUNK_INTERVAL_MS);
        return;
      } catch {
        // Fall through to MediaRecorder if AudioWorklet cannot load in this browser context.
        await releaseMedia();
        streamRef.current = stream;
      }
    }

    if (typeof MediaRecorder !== 'undefined') {
      activeRef.current = true;
      setState('recording');
      const recordSegment = () => {
        if (!activeRef.current || !streamRef.current) return;
        const offsetMs = Math.max(0, Math.round(performance.now() - sessionStartRef.current));
        const recorder = new MediaRecorder(streamRef.current);
        recorderRef.current = recorder;
        const parts: BlobPart[] = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) parts.push(ev.data);
        };
        recorder.onstop = () => {
          if (parts.length > 0) {
            const mime = recorder.mimeType || 'audio/webm';
            const ext = mime.includes('ogg') ? 'ogg' : 'webm';
            enqueueUpload(new Blob(parts, { type: mime }), offsetMs, `chunk.${ext}`);
          }
          if (activeRef.current) recordSegment();
        };
        recorder.start();
        timerRef.current = window.setTimeout(() => {
          if (recorder.state === 'recording') recorder.stop();
        }, CHUNK_INTERVAL_MS);
      };
      recordSegment();
      return;
    }

    await releaseMedia();
    setState('error');
    setError('This browser does not support microphone recording.');
  }, [enqueueUpload, flushPcm, releaseMedia]);

  useEffect(() => {
    if (sessionEnded) void stop();
  }, [sessionEnded, stop]);

  useEffect(
    () => () => {
      activeRef.current = false;
      void releaseMedia();
    },
    [releaseMedia],
  );

  return {
    supported,
    state,
    level,
    chunksSent,
    linesCreated,
    processing,
    retainAudio,
    setRetainAudio,
    error,
    start,
    stop,
  };
}
