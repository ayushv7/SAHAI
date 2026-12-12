"""Benchmark WhisperSpeechProvider on real audio (CPU int8, Silero VAD).

Usage:
    cd apps/server
    uv run python scripts/benchmark_whisper.py --audio path/to/speech.wav
"""

from __future__ import annotations

import argparse
import resource
import time
import wave
from pathlib import Path

from saha_server.config import Settings
from saha_server.providers.speech import WhisperSpeechProvider, decode_audio_to_pcm16k


def _wav_duration_seconds(audio_bytes: bytes, max_seconds: float) -> float:
    pcm = decode_audio_to_pcm16k(audio_bytes, max_seconds=max_seconds)
    return float(pcm.size) / 16_000.0


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Benchmark local faster-whisper speech recognition."
    )
    parser.add_argument("--audio", type=Path, required=True, help="Path to a WAV/WebM/OGG clip.")
    parser.add_argument("--model", default="small", help="Whisper model name (default: small).")
    parser.add_argument("--model-path", type=Path, default=None, help="Optional local model dir.")
    parser.add_argument("--language", default="en", help="Language code or 'auto' (default: en).")
    parser.add_argument("--runs", type=int, default=3, help="Timed runs after warmup (default: 3).")
    args = parser.parse_args()

    audio_bytes = args.audio.read_bytes()
    settings = Settings(
        speech="whisper",
        whisper_model=args.model,
        whisper_model_path=args.model_path,
        whisper_language=None if args.language == "auto" else args.language,
    )
    provider = WhisperSpeechProvider.from_settings(settings)
    duration_s = _wav_duration_seconds(audio_bytes, settings.whisper_max_chunk_seconds)

    t0 = time.perf_counter()
    warmup_segments = provider.transcribe_chunk(audio_bytes)
    cold_s = time.perf_counter() - t0

    run_times: list[float] = []
    last_segments = warmup_segments
    for _ in range(max(1, args.runs)):
        start = time.perf_counter()
        last_segments = provider.transcribe_chunk(audio_bytes)
        run_times.append(time.perf_counter() - start)

    avg_s = sum(run_times) / len(run_times)
    rtf = avg_s / duration_s if duration_s > 0 else 0.0
    rss_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0

    print(f"Audio file: {args.audio} ({duration_s:.2f}s)")
    lang = settings.whisper_language or "auto"
    print(
        f"Model: {settings.whisper_model_path or settings.whisper_model}"
        f" ({settings.whisper_device}, {settings.whisper_compute_type}, lang={lang})"
    )
    print(f"Cold load + first transcribe: {cold_s:.3f}s")
    print(f"Warm transcribe avg ({len(run_times)} runs): {avg_s:.3f}s (RTF={rtf:.2f}x)")
    print(f"Peak process RSS: {rss_mb:.1f} MB")
    print("Transcript segments:")
    for seg in last_segments:
        print(f"  [{seg.start_s:.2f}s - {seg.end_s:.2f}s] {seg.text}")


if __name__ == "__main__":
    # Keep wave imported only for typing/compat checks when inspecting WAV headers manually.
    _ = wave
    main()
