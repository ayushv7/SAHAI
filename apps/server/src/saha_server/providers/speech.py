"""SpeechProvider: turns the teacher's voice into caption text.

Implementations:
- ScriptedLecture (default, simulated): plays a fixed lecture script at a natural pace.
- WhisperSpeechProvider (`SPEECH=whisper`, real local STT): runs faster-whisper (default:
  small, CPU int8) with integrated Silero VAD completely offline on the school server.
"""

from __future__ import annotations

import asyncio
import io
import json
import logging
import threading
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

import av
import numpy as np

from saha_server.config import Settings
from saha_server.limiters import BoundedSlotLimiter

log = logging.getLogger(__name__)

PARTIAL_EVERY_WORDS = 3
SAMPLE_RATE_HZ = 16_000
_MAX_NO_SPEECH_PROB = 0.85
_BLOCKED_AUDIO_PREFIXES = (b"<!doctype", b"<html", b"<?xml", b"\x7fELF", b"MZ")


class InvalidAudioError(ValueError):
    """Raised when uploaded audio bytes cannot be decoded."""


class AudioTooLongError(ValueError):
    """Raised when an audio chunk exceeds the maximum permitted duration."""


class AudioBusyError(RuntimeError):
    """Raised when too many concurrent audio chunks are already waiting."""


class SpeechUnavailableError(RuntimeError):
    """Raised when the configured local Whisper model cannot be loaded."""


@dataclass(frozen=True)
class SpeechEvent:
    text: str
    final: bool


@dataclass(frozen=True)
class TranscribedSegment:
    text: str
    start_s: float
    end_s: float


class SpeechProvider(Protocol):
    name: str
    simulated: bool
    push_based: bool

    def stream(self) -> AsyncIterator[SpeechEvent]:
        """Yields growing partial text for the current line, then the final line."""
        ...


class ScriptedLecture:
    name = "Scripted lecture"
    simulated = True
    push_based = False

    def __init__(self, lines: list[str], pace_seconds: float) -> None:
        self.lines = lines
        self.pace_seconds = pace_seconds

    @classmethod
    def from_file(cls, path: Path, pace_seconds: float) -> ScriptedLecture:
        script = json.loads(path.read_text(encoding="utf-8"))
        lines = [str(line) for line in script["lines"]]
        if not lines:
            raise ValueError(f"Lecture script {path} has no lines")
        return cls(lines, pace_seconds)

    async def stream(self) -> AsyncIterator[SpeechEvent]:
        for line in self.lines:
            words = line.split()
            steps = range(PARTIAL_EVERY_WORDS, len(words), PARTIAL_EVERY_WORDS)
            delay = self.pace_seconds / (len(steps) + 1)
            for end in steps:
                await asyncio.sleep(delay)
                yield SpeechEvent(text=" ".join(words[:end]), final=False)
            await asyncio.sleep(delay)
            yield SpeechEvent(text=line, final=True)


def decode_audio_to_pcm16k(audio_bytes: bytes, *, max_seconds: float) -> np.ndarray:
    """Decodes an audio container (WAV, WebM/Opus, OGG, MP4) in memory to 16 kHz mono float32."""
    if not audio_bytes:
        raise InvalidAudioError("The audio chunk is empty.")
    head = audio_bytes[:32].lstrip().lower()
    if any(head.startswith(p.lower()) for p in _BLOCKED_AUDIO_PREFIXES):
        raise InvalidAudioError("Uploaded file is not a valid audio container.")
    max_samples = int(max_seconds * SAMPLE_RATE_HZ)
    resampler = av.AudioResampler(format="flt", layout="mono", rate=SAMPLE_RATE_HZ)
    chunks: list[np.ndarray] = []
    total_samples = 0
    try:
        with av.open(io.BytesIO(audio_bytes)) as container:
            if not container.streams.audio:
                raise InvalidAudioError("The uploaded audio contains no audio stream.")
            for frame in container.decode(audio=0):
                for resampled in resampler.resample(frame):
                    arr = resampled.to_ndarray().reshape(-1)
                    total_samples += arr.size
                    if total_samples > max_samples:
                        raise AudioTooLongError(
                            f"Audio chunk exceeds the {max_seconds:g}s duration limit."
                        )
                    chunks.append(arr)
            for flushed in resampler.resample(None):
                arr = flushed.to_ndarray().reshape(-1)
                total_samples += arr.size
                if total_samples > max_samples:
                    raise AudioTooLongError(
                        f"Audio chunk exceeds the {max_seconds:g}s duration limit."
                    )
                chunks.append(arr)
    except (InvalidAudioError, AudioTooLongError):
        raise
    except (av.FFmpegError, OSError, ValueError) as error:
        raise InvalidAudioError("Could not decode the uploaded audio chunk.") from error

    if not chunks:
        return np.zeros(0, dtype=np.float32)
    pcm = np.concatenate(chunks).astype(np.float32, copy=False)
    pcm = np.nan_to_num(pcm, nan=0.0, posinf=0.0, neginf=0.0)
    return np.clip(pcm, -1.0, 1.0)


class AudioLimiter(BoundedSlotLimiter):
    """Bounds concurrent Whisper transcriptions and waiting queue depth to protect CPU/RAM."""

    def __init__(self, max_concurrent: int = 1, max_queue: int = 2) -> None:
        super().__init__(
            max_concurrent,
            max_queue,
            lambda: AudioBusyError(
                "Speech recognition is busy. The next audio chunk will retry shortly."
            ),
        )


class WhisperSpeechProvider:
    """Real local speech recognition via faster-whisper + Silero VAD (offline-capable)."""

    name = "Local Whisper"
    simulated = False
    push_based = True

    def __init__(
        self,
        *,
        model: str = "small",
        model_path: Path | None = None,
        device: str = "cpu",
        compute_type: str = "int8",
        language: str | None = "en",
        local_files_only: bool = True,
        cpu_threads: int = 0,
        vad_threshold: float = 0.5,
        min_silence_ms: int = 500,
        max_chunk_seconds: float = 30.0,
        model_factory: Callable[[], Any] | None = None,
        audio_decoder: Callable[[bytes], np.ndarray] | None = None,
    ) -> None:
        self.model_name = model
        self.model_path = model_path
        self.device = device
        self.compute_type = compute_type
        self.language = language
        self.local_files_only = local_files_only
        self.cpu_threads = cpu_threads
        self.vad_threshold = vad_threshold
        self.min_silence_ms = min_silence_ms
        self.max_chunk_seconds = max_chunk_seconds
        self._model_factory = model_factory
        self._audio_decoder = audio_decoder
        self._model: Any | None = None
        self._load_lock = threading.Lock()
        self._infer_lock = threading.Lock()

    @classmethod
    def from_settings(cls, settings: Settings) -> WhisperSpeechProvider:
        return cls(
            model=settings.whisper_model,
            model_path=settings.whisper_model_path,
            device=settings.whisper_device,
            compute_type=settings.whisper_compute_type,
            language=settings.whisper_language,
            local_files_only=settings.whisper_local_files_only,
            cpu_threads=settings.whisper_cpu_threads,
            vad_threshold=settings.whisper_vad_threshold,
            min_silence_ms=settings.whisper_min_silence_ms,
            max_chunk_seconds=settings.whisper_max_chunk_seconds,
        )

    def _get_model(self) -> Any:
        if self._model is not None:
            return self._model
        with self._load_lock:
            if self._model is not None:
                return self._model
            if self._model_factory is not None:
                self._model = self._model_factory()
                return self._model
            target = str(self.model_path) if self.model_path is not None else self.model_name
            if self.model_path is not None and not self.model_path.exists():
                raise SpeechUnavailableError(
                    f"Local Whisper model path does not exist: {self.model_path}"
                )
            try:
                from faster_whisper import WhisperModel

                self._model = WhisperModel(
                    target,
                    device=self.device,
                    compute_type=self.compute_type,
                    cpu_threads=self.cpu_threads,
                    local_files_only=self.local_files_only,
                )
            except Exception as error:
                log.exception("Failed to load Whisper model %s", target)
                raise SpeechUnavailableError(
                    f"Local Whisper model '{target}' could not be loaded for offline use. "
                    "Ensure the model is downloaded locally or check WHISPER_MODEL_PATH."
                ) from error
            return self._model

    def transcribe_chunk(self, audio_bytes: bytes) -> list[TranscribedSegment]:
        """Decodes and transcribes one short audio chunk using Silero VAD."""
        pcm = (
            self._audio_decoder(audio_bytes)
            if self._audio_decoder is not None
            else decode_audio_to_pcm16k(audio_bytes, max_seconds=self.max_chunk_seconds)
        )
        if pcm.size == 0:
            return []

        with self._infer_lock:
            model = self._get_model()
            try:
                segments, _info = model.transcribe(
                    pcm,
                    language=self.language,
                    task="transcribe",
                    beam_size=5,
                    condition_on_previous_text=False,
                    vad_filter=True,
                    vad_parameters={
                        "threshold": self.vad_threshold,
                        "min_silence_duration_ms": self.min_silence_ms,
                    },
                )
                results: list[TranscribedSegment] = []
                for seg in segments:
                    no_speech = getattr(seg, "no_speech_prob", 0.0)
                    if isinstance(no_speech, (int, float)) and no_speech >= _MAX_NO_SPEECH_PROB:
                        continue
                    text = " ".join(str(seg.text).split()).strip()
                    if not text:
                        continue
                    results.append(
                        TranscribedSegment(
                            text=text,
                            start_s=max(0.0, float(seg.start)),
                            end_s=max(0.0, float(seg.end)),
                        )
                    )
                return results
            except SpeechUnavailableError:
                raise
            except Exception as error:
                log.exception("Whisper transcription failed")
                raise SpeechUnavailableError(
                    "Local Whisper failed while processing the audio chunk."
                ) from error

    async def stream(self) -> AsyncIterator[SpeechEvent]:
        """Push-based provider: transcripts arrive via teacher audio uploads, not a fixed script."""
        if False:  # pragma: no cover - satisfies AsyncIterator typing cleanly
            yield SpeechEvent(text="", final=True)


def create_speech_provider(settings: Settings) -> SpeechProvider:
    match settings.speech:
        case "scripted":
            return ScriptedLecture.from_file(
                settings.fixtures_dir / settings.lecture_script, settings.lecture_pace_seconds
            )
        case "whisper":
            return WhisperSpeechProvider.from_settings(settings)
