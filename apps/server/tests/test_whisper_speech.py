import concurrent.futures
import io
import threading
import time
import wave
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import av
import numpy as np
import pytest
from fastapi.testclient import TestClient

from saha_server.app import create_student_app, create_teacher_app
from saha_server.config import Settings
from saha_server.providers.speech import (
    AudioTooLongError,
    InvalidAudioError,
    ScriptedLecture,
    SpeechUnavailableError,
    WhisperSpeechProvider,
    create_speech_provider,
    decode_audio_to_pcm16k,
)
from tests.conftest import log_in_teacher, upload_chapter, wait_for_runner, wait_until


def _make_wav(duration_s: float = 0.5, sample_rate: int = 16_000) -> bytes:
    samples = int(duration_s * sample_rate)
    t = np.arange(samples, dtype=np.float32) / sample_rate
    pcm = (np.sin(2.0 * np.pi * 440.0 * t) * 0.25 * 32767.0).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(pcm.tobytes())
    return buf.getvalue()


def _make_webm_opus(duration_s: float = 0.2) -> bytes:
    buf = io.BytesIO()
    with av.open(buf, mode="w", format="webm") as out:
        stream = out.add_stream("libopus", rate=48_000)
        total = int(duration_s * 48_000)
        for offset in range(0, total, 960):
            count = min(960, total - offset)
            frame = av.AudioFrame.from_ndarray(
                np.zeros((1, count), dtype=np.float32), format="flt", layout="mono"
            )
            frame.sample_rate = 48_000
            for pkt in stream.encode(frame):
                out.mux(pkt)
        for pkt in stream.encode(None):
            out.mux(pkt)
    return buf.getvalue()


class FakeWhisperModel:
    def __init__(self, responder: Any = None) -> None:
        self.calls: list[dict[str, Any]] = []
        self.responder = responder or (
            lambda _pcm: [
                SimpleNamespace(text="An electric current is a flow of charge.", start=0.1, end=1.4)
            ]
        )

    def transcribe(self, audio: np.ndarray, **kwargs: Any) -> tuple[list[Any], Any]:
        self.calls.append({"audio": audio, "kwargs": kwargs})
        segments = self.responder(audio)
        return segments, SimpleNamespace(language=kwargs.get("language") or "en")


def _whisper_settings(
    tmp_path: Path,
    *,
    max_concurrent: int = 1,
    max_queue: int = 2,
    allow_retention: bool = True,
) -> Settings:
    return Settings(
        data_dir=tmp_path / "data",
        watch_interval_s=0.02,
        speech="whisper",
        whisper_model="small",
        whisper_device="cpu",
        whisper_compute_type="int8",
        whisper_language="en",
        whisper_max_concurrent=max_concurrent,
        whisper_max_queue=max_queue,
        allow_audio_retention=allow_retention,
        _env_file=None,
    )


def test_speech_settings_and_factory_preserve_scripted_default(tmp_path: Path) -> None:
    default_settings = Settings(data_dir=tmp_path / "d1", _env_file=None)
    assert default_settings.speech == "scripted"
    default_provider = create_speech_provider(default_settings)
    assert isinstance(default_provider, ScriptedLecture)
    assert default_provider.simulated is True

    model_dir = tmp_path / "local-small"
    model_dir.mkdir()
    whisper_settings = Settings(
        data_dir=tmp_path / "d2",
        speech="whisper",
        whisper_model="small",
        whisper_model_path=model_dir,
        whisper_language=" auto ",
        _env_file=None,
    )
    assert whisper_settings.whisper_language is None
    assert whisper_settings.whisper_device == "cpu"
    assert whisper_settings.whisper_compute_type == "int8"

    provider = create_speech_provider(whisper_settings)
    assert isinstance(provider, WhisperSpeechProvider)
    assert provider.simulated is False
    assert provider.name == "Local Whisper"
    assert provider.push_based is True
    assert provider.model_path == model_dir


def test_whisper_provider_decodes_wav_and_webm_with_silero_vad() -> None:
    fake_model = FakeWhisperModel(
        responder=lambda _pcm: [
            SimpleNamespace(text="  First   spoken sentence. ", start=0.25, end=1.1),
            SimpleNamespace(text="   ", start=1.2, end=1.5),
            SimpleNamespace(text="Second sentence.", start=1.6, end=2.4),
        ]
    )
    provider = WhisperSpeechProvider(
        model="small",
        device="cpu",
        compute_type="int8",
        language="en",
        vad_threshold=0.55,
        min_silence_ms=400,
        max_chunk_seconds=5.0,
        model_factory=lambda: fake_model,
    )

    wav_segments = provider.transcribe_chunk(_make_wav(0.5, sample_rate=48_000))
    assert [(s.text, s.start_s) for s in wav_segments] == [
        ("First spoken sentence.", 0.25),
        ("Second sentence.", 1.6),
    ]

    webm_segments = provider.transcribe_chunk(_make_webm_opus(0.2))
    assert len(webm_segments) == 2

    assert len(fake_model.calls) == 2
    first_call = fake_model.calls[0]
    assert first_call["audio"].dtype == np.float32
    assert first_call["audio"].ndim == 1
    assert first_call["kwargs"]["language"] == "en"
    assert first_call["kwargs"]["vad_filter"] is True
    assert first_call["kwargs"]["vad_parameters"] == {
        "threshold": 0.55,
        "min_silence_duration_ms": 400,
    }
    assert first_call["kwargs"]["condition_on_previous_text"] is False

    with pytest.raises(InvalidAudioError):
        decode_audio_to_pcm16k(b"not valid audio", max_seconds=5.0)

    with pytest.raises(AudioTooLongError):
        decode_audio_to_pcm16k(_make_wav(1.5, sample_rate=16_000), max_seconds=1.0)

    missing = WhisperSpeechProvider(model_path=Path("/nonexistent/whisper-small"))
    with pytest.raises(SpeechUnavailableError, match="does not exist"):
        missing.transcribe_chunk(_make_wav(0.2))


def test_teacher_audio_to_student_websocket_relay_and_privacy_default(tmp_path: Path) -> None:
    settings = _whisper_settings(tmp_path)
    calls = 0

    def responder(_pcm: np.ndarray) -> list[Any]:
        nonlocal calls
        calls += 1
        if calls == 1:
            return [
                SimpleNamespace(text="Good morning class.", start=0.1, end=1.0),
                SimpleNamespace(text="Today we study Ohm's law.", start=1.2, end=2.5),
            ]
        return [
            SimpleNamespace(text="Voltage equals current times resistance.", start=0.3, end=2.0)
        ]

    fake_model = FakeWhisperModel(responder=responder)
    teacher_speech = WhisperSpeechProvider(model_factory=lambda: fake_model)
    student_speech = WhisperSpeechProvider(model_factory=lambda: fake_model)

    with (
        TestClient(create_student_app(settings, speech_factory=lambda: student_speech)) as student,
        TestClient(create_teacher_app(settings, speech_factory=lambda: teacher_speech)) as raw_t,
    ):
        teacher = log_in_teacher(raw_t)

        # Student server must never expose teacher audio endpoint.
        assert student.post("/api/teacher/sessions/1/audio").status_code == 404

        # Both health endpoints report non-simulated Local Whisper.
        s_health = student.get("/api/health").json()
        assert {"kind": "speech", "name": "Local Whisper", "simulated": False} in s_health[
            "providers"
        ]
        t_health = teacher.get("/api/teacher/health").json()
        assert t_health["speech"] == {
            "kind": "speech",
            "name": "Local Whisper",
            "simulated": False,
        }

        chapter = upload_chapter(teacher, notes=False)
        session = teacher.post("/api/teacher/sessions", json={"chapter_id": chapter["id"]}).json()
        wait_for_runner(student, session["id"])

        wav = _make_wav(0.5)
        with student.websocket_connect(f"/ws/sessions/{session['id']}") as ws:
            hello = ws.receive_json()
            assert hello == {
                "type": "hello",
                "session_id": session["id"],
                "status": "live",
                "lines": [],
            }

            # Chunk 1: default retain_audio omitted -> raw audio NOT retained.
            res1 = teacher.post(
                f"/api/teacher/sessions/{session['id']}/audio",
                data={"offset_ms": "0"},
                files={"audio": ("chunk.wav", wav, "audio/wav")},
            )
            assert res1.status_code == 200, res1.text
            assert res1.json()["retained"] is False
            assert [
                (line["seq"], line["text"], line["offset_ms"]) for line in res1.json()["lines"]
            ] == [
                (1, "Good morning class.", 100),
                (2, "Today we study Ohm's law.", 1200),
            ]
            assert not settings.audio_dir.exists()

            msg1 = ws.receive_json()
            msg2 = ws.receive_json()
            assert msg1 == {"type": "final", "line": res1.json()["lines"][0]}
            assert msg2 == {"type": "final", "line": res1.json()["lines"][1]}

            # Chunk 2: explicit opt-in retain_audio=true -> raw audio saved.
            res2 = teacher.post(
                f"/api/teacher/sessions/{session['id']}/audio",
                data={"offset_ms": "3000", "retain_audio": "true"},
                files={"audio": ("chunk2.wav", wav, "audio/wav")},
            )
            assert res2.status_code == 200
            assert res2.json()["retained"] is True
            assert res2.json()["lines"] == [
                {
                    "seq": 3,
                    "text": "Voltage equals current times resistance.",
                    "offset_ms": 3300,
                    "corrected": False,
                }
            ]
            retained_files = list((settings.audio_dir / f"session-{session['id']}").glob("*.wav"))
            assert len(retained_files) == 1
            assert retained_files[0].read_bytes() == wav

            msg3 = ws.receive_json()
            assert msg3 == {"type": "final", "line": res2.json()["lines"][0]}

            # End class -> student sees end message and transcript is indexed into chapter chunks.
            ended = teacher.post(f"/api/teacher/sessions/{session['id']}/end")
            assert ended.status_code == 200
            assert ws.receive_json() == {"type": "end"}

        wait_until(lambda: session["id"] not in student.app.state.hub.live)
        detail = student.get(f"/api/chapters/{chapter['id']}").json()
        transcript_lines = detail["transcripts"][0]["lines"]
        assert [line["text"] for line in transcript_lines] == [
            "Good morning class.",
            "Today we study Ohm's law.",
            "Voltage equals current times resistance.",
        ]
        assert any(
            c["source"] == "transcript" and "Ohm's law" in c["text"] for c in detail["chunks"]
        )


def test_concurrent_audio_requests_are_serialized_and_bounded(tmp_path: Path) -> None:
    settings = _whisper_settings(tmp_path, max_concurrent=1, max_queue=1)
    active = 0
    max_seen = 0
    counter = 0
    guard = threading.Lock()
    entered = threading.Event()

    def slow_responder(_pcm: np.ndarray) -> list[Any]:
        nonlocal active, max_seen, counter
        with guard:
            active += 1
            max_seen = max(max_seen, active)
            counter += 1
            idx = counter
        entered.set()
        time.sleep(0.15)
        with guard:
            active -= 1
        return [SimpleNamespace(text=f"Line {idx}.", start=0.1, end=0.5)]

    fake_model = FakeWhisperModel(responder=slow_responder)
    provider = WhisperSpeechProvider(model_factory=lambda: fake_model)

    with TestClient(create_teacher_app(settings, speech_factory=lambda: provider)) as raw_t:
        teacher = log_in_teacher(raw_t)
        chapter = upload_chapter(teacher, notes=False)
        session = teacher.post("/api/teacher/sessions", json={"chapter_id": chapter["id"]}).json()
        wav = _make_wav(0.3)

        def send_one(offset: int) -> int:
            resp = teacher.post(
                f"/api/teacher/sessions/{session['id']}/audio",
                data={"offset_ms": str(offset)},
                files={"audio": ("chunk.wav", wav, "audio/wav")},
            )
            return resp.status_code

        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
            futures = [pool.submit(send_one, i * 1000) for i in range(5)]
            statuses = [f.result() for f in futures]

        assert max_seen == 1
        assert 200 in statuses
        assert 429 in statuses


def test_audio_upload_guards_for_scripted_and_ended_sessions(
    student: TestClient, teacher: TestClient
) -> None:
    chapter = upload_chapter(teacher, notes=False)
    session = teacher.post("/api/teacher/sessions", json={"chapter_id": chapter["id"]}).json()
    wait_for_runner(student, session["id"])
    wait_until(lambda: student.get(f"/api/sessions/{session['id']}").json()["status"] == "ended")

    # Default SPEECH=scripted rejects audio uploads cleanly.
    res = teacher.post(
        f"/api/teacher/sessions/{session['id']}/audio",
        files={"audio": ("chunk.wav", _make_wav(0.2), "audio/wav")},
    )
    assert res.status_code == 409
    assert "SPEECH=whisper" in res.json()["detail"]

    # Unauthenticated request rejected.
    teacher.cookies.clear()
    unauth = teacher.post(
        f"/api/teacher/sessions/{session['id']}/audio",
        files={"audio": ("chunk.wav", _make_wav(0.2), "audio/wav")},
    )
    assert unauth.status_code == 401


def _hf_small_cached() -> bool:
    cache_dir = (
        Path.home() / ".cache" / "huggingface" / "hub" / "models--Systran--faster-whisper-small"
    )
    return cache_dir.is_dir()


@pytest.mark.skipif(not _hf_small_cached(), reason="faster-whisper-small not cached locally")
def test_cached_real_whisper_model_transcribes_synthetic_fixture() -> None:
    from saha_server.config import REPO_ROOT

    synth_wav = REPO_ROOT / "fixtures" / "lecture" / "electric-circuits-synthetic.wav"
    assert synth_wav.is_file()
    provider = WhisperSpeechProvider(
        model="small",
        device="cpu",
        compute_type="int8",
        language="en",
        local_files_only=True,
    )
    segments = provider.transcribe_chunk(synth_wav.read_bytes())
    transcript = " ".join(seg.text for seg in segments).lower()
    assert len(segments) >= 1
    assert "current" in transcript or "charge" in transcript


def test_whisper_silence_noise_gating_spoof_rejection_and_audio_cleanup(tmp_path: Path) -> None:
    def guard_responder(_pcm: np.ndarray) -> list[Any]:
        return [
            SimpleNamespace(text="Thank you.", start=0.0, end=0.5, no_speech_prob=0.95),
            SimpleNamespace(text="Real spoken line.", start=0.5, end=1.2, no_speech_prob=0.1),
        ]

    provider = WhisperSpeechProvider(
        model_factory=lambda: FakeWhisperModel(responder=guard_responder)
    )
    # High no_speech_prob hallucinations are filtered out while spoken segments remain.
    segs = provider.transcribe_chunk(_make_wav(0.3))
    assert [s.text for s in segs] == ["Real spoken line."]

    # Real local Whisper + Silero VAD suppresses pure silence when cached locally.
    if _hf_small_cached():
        real_provider = WhisperSpeechProvider(
            model="small",
            device="cpu",
            compute_type="int8",
            language="en",
            local_files_only=True,
        )
        silent_pcm = np.zeros(16_000, dtype=np.int16)
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(16_000)
            wf.writeframes(silent_pcm.tobytes())
        assert real_provider.transcribe_chunk(buf.getvalue()) == []

    # Spoofed HTML upload rejected & retained session audio can be explicitly deleted.
    settings = _whisper_settings(tmp_path)
    with TestClient(create_teacher_app(settings, speech_factory=lambda: provider)) as raw_t:
        teacher = log_in_teacher(raw_t)
        ch = upload_chapter(teacher, notes=False)
        session = teacher.post("/api/teacher/sessions", json={"chapter_id": ch["id"]}).json()

        html_bad = teacher.post(
            f"/api/teacher/sessions/{session['id']}/audio",
            files={"audio": ("bad.wav", b"<!DOCTYPE html><html></html>", "audio/wav")},
        )
        assert html_bad.status_code == 422

        ok = teacher.post(
            f"/api/teacher/sessions/{session['id']}/audio",
            data={"retain_audio": "true"},
            files={"audio": ("clip.wav", _make_wav(0.3), "audio/wav")},
        )
        assert ok.status_code == 200
        assert ok.json()["retained"] is True
        cleaned = teacher.delete(f"/api/teacher/sessions/{session['id']}/audio")
        assert cleaned.status_code == 200
        assert cleaned.json()["deleted_files"] == 1
