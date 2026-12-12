import { useCallback, useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Mic, Square, X } from 'lucide-react';
import { concatFloat32, downsampleTo16k, encodeWav16k } from '@saha/ui/wavEncoder';
import { api, errorMessage } from '../lib/api';
import { reducedMotion } from '../lib/motion';
import { collectPageContext, performScrollAction, type LivePageSnapshot } from '../lib/pageContext';
import { getSpeechEngine } from '../lib/speech/useReadAloud';
import { useAnnouncer } from '../stores/announcer';
import { applySettingsPatch, useSettings } from '../stores/settings';
import { useToasts } from '../stores/toast';
import { AdaptiveIcon } from '../theme/M3Icons';
import { M3Button, M3IconButton, M3TextField } from '../design-system/material3/components';

type CapturePhase = 'idle' | 'recording' | 'processing';

const MAX_COMMAND_MS = 12_000;

const WORKLET_CODE = `
class SahaVoiceCmdCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (ch && ch.length) {
      const copy = new Float32Array(ch);
      this.port.postMessage(copy, [copy.buffer]);
    }
    return true;
  }
}
registerProcessor('saha-voice-cmd-capture', SahaVoiceCmdCapture);
`;

function mediaDevicesApi(): MediaDevices | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
}

function audioCtxCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/**
 * Page-aware central navbar voice controller.
 * Press the navbar button or Alt+Shift+V to capture speech, or type a command. Understands the
 * current page (visible text, headings, interactive buttons, scroll state) as well as SAHA routes
 * via local Whisper + Ollama.
 */
export function VoiceCommandButton() {
  const id = useId();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const pathways = useSettings((s) => s.pathways);
  const speechRate = useSettings((s) => s.speechRate);
  const voiceURI = useSettings((s) => s.voiceURI);
  const announce = useAnnouncer((s) => s.announce);
  const toast = useToasts((s) => s.show);

  const [phase, setPhase] = useState<CapturePhase>('idle');
  const [panelOpen, setPanelOpen] = useState(false);
  const [typedCommand, setTypedCommand] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastAnchor, setLastAnchor] = useState<{ href: string; label: string } | null>(null);

  const phaseRef = useRef<CapturePhase>('idle');
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const nodeRef = useRef<AudioNode | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const mediaChunksRef = useRef<Blob[]>([]);
  const autoStopRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const snapshotRef = useRef<LivePageSnapshot | null>(null);

  const updatePhase = useCallback((next: CapturePhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const releaseCapture = useCallback(async () => {
    if (autoStopRef.current !== null) {
      window.clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    try {
      nodeRef.current?.disconnect();
    } catch {
      // Ignore already-disconnected audio node.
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

  useEffect(
    () => () => {
      void releaseCapture();
    },
    [releaseCapture],
  );

  const speakResponse = useCallback(
    (text: string) => {
      const engine = getSpeechEngine();
      if (!engine.supported || !text.trim()) return;
      engine.speak(text, {
        rate: speechRate,
        voiceURI,
        onEnd: () => undefined,
        onError: () => undefined,
      });
    },
    [speechRate, voiceURI],
  );

  const handleResolution = useCallback(
    (result: Awaited<ReturnType<typeof api.voiceNavigate>>, snapshot: LivePageSnapshot) => {
      if (result.setting_patch) {
        applySettingsPatch(result.setting_patch);
      }

      if (!result.resolved) {
        setError(result.reason);
        setPanelOpen(true);
        announce(result.reason);
        return;
      }

      const action = result.action ?? (result.route ? 'navigate' : 'none');

      if (action === 'click_control' && result.target_control_id) {
        const el = snapshot.controlMap.get(result.target_control_id);
        if (el) {
          if (typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
          }
          el.focus({ preventScroll: true });
          el.click();
          const msg = result.reason || `Clicked ${result.title}`;
          toast(msg);
          announce(msg);
          setStatusMessage(msg);
          setPanelOpen(false);
          return;
        }
      }

      if (action === 'scroll') {
        const outcome = performScrollAction({
          direction: result.scroll_direction ?? null,
          headingId: result.scroll_heading_id ?? null,
          elementId: result.scroll_element_id ?? null,
          scrollPctTarget: result.scroll_pct_target ?? null,
          headingMap: snapshot.headingMap,
          anchorMap: snapshot.anchorMap,
          controlMap: snapshot.controlMap,
          reducedMotion: reducedMotion(),
        });
        const href = result.scroll_href ?? outcome.scrolledTo ?? null;
        if (href) {
          setLastAnchor({ href, label: result.title });
        }
        toast(result.reason);
        announce(result.reason);
        setStatusMessage(result.reason);
        setPanelOpen(false);
        return;
      }

      if (action === 'answer') {
        const answer = result.answer_text || result.reason;
        setStatusMessage(answer);
        setPanelOpen(true);
        announce(answer);
        if (result.speak) speakResponse(answer);
        return;
      }

      if (action === 'adjust_setting') {
        toast(result.reason);
        announce(result.reason);
        setStatusMessage(result.reason);
        setPanelOpen(false);
        return;
      }

      if (result.route) {
        const prefix = result.transcript ? `Heard "${result.transcript}" · ` : '';
        const msg = `${prefix}Opening ${result.title}`;
        toast(msg);
        announce(msg);
        setStatusMessage(result.reason);
        setPanelOpen(false);
        void navigate(result.route);
        if (typeof window.scrollTo === 'function') window.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }

      setStatusMessage(result.reason);
      announce(result.reason);
    },
    [announce, navigate, speakResponse, toast],
  );

  const runTextCommand = useCallback(
    async (text: string) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      const snapshot = collectPageContext(pathname);
      updatePhase('processing');
      setError(null);
      setStatusMessage('Reading page and resolving command…');
      try {
        const res = await api.voiceNavigate({
          transcript: cleaned,
          current_path: pathname,
          pathways,
          page_context: snapshot.context,
        });
        handleResolution(res, snapshot);
      } catch (cause) {
        const msg = errorMessage(cause);
        setError(msg);
        setPanelOpen(true);
        toast(msg);
      } finally {
        updatePhase('idle');
      }
    },
    [handleResolution, pathname, pathways, toast, updatePhase],
  );

  const submitAudioClip = useCallback(
    async (blob: Blob, filename: string) => {
      const snapshot = snapshotRef.current ?? collectPageContext(pathname);
      snapshotRef.current = null;
      updatePhase('processing');
      setError(null);
      setStatusMessage('Transcribing speech and inspecting page…');
      try {
        const res = await api.voiceNavigateAudio(
          blob,
          pathname,
          pathways,
          filename,
          snapshot.context,
        );
        handleResolution(res, snapshot);
      } catch (cause) {
        const msg = errorMessage(cause);
        setError(`${msg} You can type your request below instead.`);
        setPanelOpen(true);
        toast(msg);
      } finally {
        updatePhase('idle');
      }
    },
    [handleResolution, pathname, pathways, toast, updatePhase],
  );

  const stopAndProcess = useCallback(async () => {
    if (phaseRef.current !== 'recording') return;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      const rec = recorderRef.current;
      recorderRef.current = null;
      await new Promise<void>((resolve) => {
        rec.onstop = () => {
          resolve();
        };
        try {
          rec.stop();
        } catch {
          resolve();
        }
      });
      await releaseCapture();
      const parts = mediaChunksRef.current;
      mediaChunksRef.current = [];
      const blob = new Blob(parts, { type: rec.mimeType || 'audio/webm' });
      if (blob.size < 64) {
        updatePhase('idle');
        setError('No audio was captured. Speak closer to your mic or type below.');
        setPanelOpen(true);
        return;
      }
      await submitAudioClip(blob, 'voice-command.webm');
      return;
    }

    const sampleRate = ctxRef.current?.sampleRate ?? 16_000;
    const pcm = pcmChunksRef.current;
    pcmChunksRef.current = [];
    await releaseCapture();
    if (pcm.length === 0) {
      updatePhase('idle');
      setError('No audio was captured. Speak after pressing Voice go, or type below.');
      setPanelOpen(true);
      return;
    }
    const merged = concatFloat32(pcm);
    const downsampled = downsampleTo16k(merged, sampleRate);
    if (downsampled.length < 800) {
      updatePhase('idle');
      setError('Recording was too short. Hold for a full phrase or type your request.');
      setPanelOpen(true);
      return;
    }
    const wav = encodeWav16k(downsampled);
    await submitAudioClip(wav, 'voice-command.wav');
  }, [releaseCapture, submitAudioClip, updatePhase]);

  const startRecording = useCallback(async () => {
    if (phaseRef.current !== 'idle') return;
    getSpeechEngine().cancel();
    snapshotRef.current = collectPageContext(pathname);
    setError(null);
    setStatusMessage(null);

    const devices = mediaDevicesApi();
    if (!devices || typeof devices.getUserMedia !== 'function') {
      setPanelOpen(true);
      setError(
        'Microphone capture is unavailable in this browser context. Type a page or action below.',
      );
      window.setTimeout(() => inputRef.current?.focus(), 20);
      return;
    }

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
      setPanelOpen(true);
      setError(`${errorMessage(cause)} Type a command below instead.`);
      window.setTimeout(() => inputRef.current?.focus(), 20);
      return;
    }

    streamRef.current = stream;
    pcmChunksRef.current = [];
    mediaChunksRef.current = [];

    const Ctx = audioCtxCtor();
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
        const worklet = new AudioWorkletNode(ctx, 'saha-voice-cmd-capture');
        const silent = ctx.createGain();
        silent.gain.value = 0;
        worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
          if (phaseRef.current === 'recording') pcmChunksRef.current.push(event.data);
        };
        source.connect(worklet);
        worklet.connect(silent);
        silent.connect(ctx.destination);
        nodeRef.current = worklet;
        updatePhase('recording');
        setPanelOpen(true);
        announce('Listening. Ask a question, click a button, scroll, or say a page.');
        autoStopRef.current = window.setTimeout(() => {
          void stopAndProcess();
        }, MAX_COMMAND_MS);
        return;
      } catch {
        // Fall through cleanly to MediaRecorder fallback below.
      }
    }

    if (typeof MediaRecorder !== 'undefined') {
      const rec = new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) mediaChunksRef.current.push(ev.data);
      };
      rec.start();
      updatePhase('recording');
      setPanelOpen(true);
      announce('Listening. Ask a question, click a button, scroll, or say a page.');
      autoStopRef.current = window.setTimeout(() => {
        void stopAndProcess();
      }, MAX_COMMAND_MS);
      return;
    }

    await releaseCapture();
    setPanelOpen(true);
    setError('No audio recorder is supported in this browser. Type your request below.');
  }, [announce, pathname, releaseCapture, stopAndProcess, updatePhase]);

  const cancelCapture = useCallback(() => {
    recorderRef.current = null;
    pcmChunksRef.current = [];
    mediaChunksRef.current = [];
    snapshotRef.current = null;
    void releaseCapture();
    updatePhase('idle');
    setPanelOpen(false);
    setError(null);
    announce('Voice control closed.');
  }, [announce, releaseCapture, updatePhase]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && event.shiftKey && (event.key === 'V' || event.key === 'v')) {
        event.preventDefault();
        if (phaseRef.current === 'recording') {
          void stopAndProcess();
        } else if (phaseRef.current === 'idle') {
          void startRecording();
        }
      } else if (event.key === 'Escape' && (phaseRef.current === 'recording' || panelOpen)) {
        cancelCapture();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [cancelCapture, panelOpen, startRecording, stopAndProcess]);

  const onTypedSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runTextCommand(typedCommand);
  };

  return (
    <div className="voice-nav">
      <button
        type="button"
        className={`button button--compact voice-nav__btn${
          phase === 'recording' ? ' is-recording' : ' button--secondary'
        }`}
        aria-pressed={phase === 'recording'}
        aria-expanded={panelOpen}
        aria-controls={`${id}-panel`}
        disabled={phase === 'processing'}
        title="Alt+Shift+V · Speak a question, button to click, scroll command, or page to open"
        onClick={() => {
          if (phase === 'recording') {
            void stopAndProcess();
          } else if (phase === 'idle') {
            void startRecording();
          }
        }}
      >
        {phase === 'recording' ? (
          <>
            <AdaptiveIcon name="stop" Lucide={Square} size={16} /> Stop &amp; go
          </>
        ) : (
          <>
            <AdaptiveIcon name="mic" Lucide={Mic} size={16} />{' '}
            {phase === 'processing' ? 'Thinking…' : 'Voice go'}
          </>
        )}
      </button>

      {panelOpen && (
        <div
          id={`${id}-panel`}
          className="voice-nav__panel"
          role="region"
          aria-label="Voice navigation"
        >
          <div className="voice-nav__panel-head">
            <strong>
              {phase === 'recording'
                ? 'Listening… speak a page, button, scroll, or question'
                : phase === 'processing'
                  ? 'Local AI is reading your screen and request…'
                  : 'Page-aware voice assistant'}
            </strong>
            <M3IconButton
              className="voice-nav__close"
              aria-label="Close voice navigation"
              onClick={cancelCapture}
            >
              <AdaptiveIcon name="close" Lucide={X} size={16} />
            </M3IconButton>
          </div>
          {statusMessage && (
            <p className="field__hint" role="status">
              {statusMessage}{' '}
              {lastAnchor && (
                <a
                  href={lastAnchor.href}
                  className="voice-nav__anchor-link"
                  onClick={(e) => {
                    e.preventDefault();
                    const snap = collectPageContext(pathname);
                    performScrollAction({
                      elementId: lastAnchor.href.replace(/^#/, ''),
                      headingMap: snap.headingMap,
                      anchorMap: snap.anchorMap,
                      controlMap: snap.controlMap,
                      reducedMotion: reducedMotion(),
                    });
                  }}
                >
                  Jump to {lastAnchor.href}
                </a>
              )}
            </p>
          )}
          {error && (
            <p className="field__error" role="alert">
              {error}
            </p>
          )}
          <form className="voice-nav__form" onSubmit={onTypedSubmit}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <M3TextField
                id={`${id}-cmd`}
                inputRef={inputRef}
                label="Type a command or question about this page"
                hideLabel
                type="text"
                value={typedCommand}
                onChange={(e) => {
                  setTypedCommand(e.target.value);
                }}
                placeholder="e.g. scroll down, what buttons are here, click Play…"
              />
            </div>
            <M3Button type="submit" variant="filled" compact disabled={phase === 'processing'}>
              Go
            </M3Button>
          </form>
        </div>
      )}
    </div>
  );
}
