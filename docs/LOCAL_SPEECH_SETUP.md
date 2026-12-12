# Local Classroom Speech Recognition Setup (faster-whisper)

SAHA supports real local, offline-capable live classroom captions on the school server via [`faster-whisper`](https://github.com/SYSTRAN/faster-whisper) (`SPEECH=whisper`) behind the `SpeechProvider` interface.

- **Default (`SPEECH=scripted`)**: Plays `fixtures/lecture/electric-circuits.json` (`ScriptedLecture`, `simulated=True`, shown as **Scripted demo**).
- **Local Whisper (`SPEECH=whisper`)**: Runs `WhisperSpeechProvider` (`simulated=False`, shown as **Local Whisper**) on CPU (`int8`, `small` model) with integrated Silero VAD.

---

## 1. Pre-install the local Whisper model

Once the `faster-whisper` model is downloaded onto the school server (into the Hugging Face cache or an explicit directory), SAHA runs with **no internet access** (`WHISPER_LOCAL_FILES_ONLY=true`).

To pre-download `Systran/faster-whisper-small` while connected to the internet:

```sh
cd apps/server
uv run python -c "from faster_whisper import WhisperModel; WhisperModel('small', device='cpu', compute_type='int8')"
```

Alternatively, place a converted CTranslate2 Whisper directory on disk and point `WHISPER_MODEL_PATH` to it.

---

## 2. Configure environment variables

Set `SPEECH=whisper` in `apps/server/.env`:

```env
SPEECH=whisper
WHISPER_MODEL=small
# Optional explicit directory path:
# WHISPER_MODEL_PATH=/opt/saha/models/faster-whisper-small
WHISPER_DEVICE=cpu
WHISPER_COMPUTE_TYPE=int8
WHISPER_LANGUAGE=en
WHISPER_LOCAL_FILES_ONLY=true
WHISPER_MAX_CONCURRENT=1
WHISPER_MAX_QUEUE=2
WHISPER_MAX_CHUNK_SECONDS=30
MAX_AUDIO_CHUNK_BYTES=5242880
ALLOW_AUDIO_RETENTION=true
```

### Configuration reference

| Variable                    | Default    | Meaning                                                          |
| --------------------------- | ---------- | ---------------------------------------------------------------- |
| `SPEECH`                    | `scripted` | `scripted` (`Scripted demo`) or `whisper` (`Local Whisper`)      |
| `WHISPER_MODEL`             | `small`    | Whisper model size (`small`, `base`, `tiny`, etc.)               |
| `WHISPER_MODEL_PATH`        | unset      | Optional explicit local CTranslate2 model directory              |
| `WHISPER_DEVICE`            | `cpu`      | Inference device (`cpu`)                                         |
| `WHISPER_COMPUTE_TYPE`      | `int8`     | Quantized precision (`int8`)                                     |
| `WHISPER_LANGUAGE`          | `en`       | ISO language code (`en`, `hi`, …) or `auto` for detection        |
| `WHISPER_LOCAL_FILES_ONLY`  | `true`     | Keeps offline schools from attempting Hugging Face network calls |
| `WHISPER_VAD_THRESHOLD`     | `0.5`      | Integrated Silero VAD speech threshold (`0.0`–`1.0`)             |
| `WHISPER_MIN_SILENCE_MS`    | `500`      | Silero VAD minimum silence split duration (ms)                   |
| `WHISPER_MAX_CONCURRENT`    | `1`        | Max simultaneous Whisper transcriptions                          |
| `WHISPER_MAX_QUEUE`         | `2`        | Max queued chunks before returning `429 Too Many Requests`       |
| `WHISPER_MAX_CHUNK_SECONDS` | `30`       | Maximum duration per uploaded chunk (seconds)                    |
| `MAX_AUDIO_CHUNK_BYTES`     | `5242880`  | Maximum upload size per chunk (5 MB)                             |
| `ALLOW_AUDIO_RETENTION`     | `true`     | Allows teachers to opt into saving raw chunks on disk            |

---

## 3. Classroom workflow & privacy

1. **Teacher captures audio**: On the teacher console (`/class/:sessionId`), **Start microphone** requests microphone permission via `navigator.mediaDevices.getUserMedia` (browsers require `https://` or `localhost`) and captures 16 kHz mono WAV chunks every 3 seconds (flushing final words on **Stop microphone**).
2. **Server transcription & concurrency protection**: `POST /api/teacher/sessions/{session_id}/audio` (authenticated with teacher PIN cookie + `X-CSRF-Token`) enforces size, duration, and concurrency limits (`AudioLimiter`), decodes audio in memory via PyAV, and transcribes with `faster-whisper` + Silero VAD.
3. **Zero raw audio retention by default**: Raw audio bytes are processed strictly in memory and discarded unless the teacher explicitly checks **Save raw audio clips on the school server (off by default)** (`retain_audio=true`).
4. **Student delivery & accessibility**: Completed lines are saved atomically into SQLite (`seq`, `offset_ms`), broadcast over `/ws/sessions/{session_id}` using the existing `CaptionMessage` (`final`) protocol, and indexed into chapter chunks when the class ends. Student screen readers (`aria-live="polite"`) only announce completed `final` lines.

---

## 4. Real-audio benchmark procedure

Run the benchmark script against a real speech recording (e.g., a 3–10 second classroom WAV or WebM clip) on the target school machine:

```sh
cd apps/server
uv run python scripts/benchmark_whisper.py --audio /path/to/classroom-sample.wav --model small --language en --runs 3
```

Example quick test using `espeak-ng` (if installed on Linux) to synthesize a spoken test WAV:

```sh
espeak-ng -w /tmp/saha-speech.wav "Good morning class. Ohm's law states that current is proportional to potential difference."
cd apps/server
uv run python scripts/benchmark_whisper.py --audio /tmp/saha-speech.wav --runs 3
```

The script reports:

- Cold model load + first-chunk transcription time
- Average warm transcription latency and **Real-Time Factor (RTF)** (`< 1.0x` means faster than real time on the school CPU)
- Peak process RSS memory usage (MB)
- Exact timestamped transcript segments produced by `faster-whisper` + Silero VAD
