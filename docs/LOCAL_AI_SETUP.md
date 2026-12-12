# Local AI, Speech, OCR, and Diagram Setup Guide

SAHA is an offline-first, school-LAN platform. Real AI components run behind provider interfaces in `apps/server/.env` without ever hardcoding API keys or auto-sending student data to external clouds.

---

## 1. Local LLM Tutor (`TUTOR=ollama`)

- **Default (`TUTOR=cached`)**: Pre-written demo answers (`CachedAnswers`, `simulated=True`) plus local BM25 retrieval.
- **Local model (`TUTOR=ollama`)**: Real local inference via `OllamaTutor` (`simulated=False`), labelled **Local model**.

### Install, select a model, start & stop Ollama

1. Install Ollama from [ollama.com](https://ollama.com/) on the school server machine (or run `systemctl start ollama` on Linux).
2. Default model: `qwen3.5:4b-q4_K_M` (3.3 GB; vision, tools and thinking capabilities). SAHA sends
   `"think": false`. Smoke-tested on the developer machine on 2026-12-12: a one-sentence JSON answer took 4.7 s,
   3.7 s of it model load. With less than 12 GB free RAM, try `qwen3.5:2b` and keep `TUTOR=cached` if it fails.

   ```sh
   ollama pull qwen3.5:4b-q4_K_M
   ollama show qwen3.5:4b-q4_K_M   # check Capabilities
   ```

3. Start / stop / check health:

   ```sh
   # Start server (if not managed by systemd)
   ollama serve

   # Check health and installed tags
   curl http://127.0.0.1:11434/api/tags
   ```

4. Model cache location on Linux: `/usr/share/ollama/.ollama/models` (when running as the `ollama` service user) or `~/.ollama/models` (when running under your user account).

### Environment configuration (`apps/server/.env`)

```env
TUTOR=ollama
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3.5:4b-q4_K_M
OLLAMA_CONTEXT_LENGTH=4096
OLLAMA_TIMEOUT_SECONDS=30
OLLAMA_KEEP_ALIVE=5m
```

Student browsers **never** talk directly to port `11434`. All requests go:

```text
Student browser -> SAHA FastAPI (:8000) -> Ollama (127.0.0.1:11434) -> Citation validation -> Student browser
```

---

## 2. Local Speech Recognition (`SPEECH=whisper`)

SAHA uses `faster-whisper==1.2.1` with Silero VAD (`small`, `cpu`, `int8`) and PyAV `av>=18,<19` (`av==18.1.1` verified on Python 3.14.10; do not upgrade `av` to 19.x due to `metadata_errors` incompatibility).

- **Default (`SPEECH=scripted`)**: Simulated scripted captions (`ScriptedLecture`).
- **Local Whisper (`SPEECH=whisper`)**: Real microphone audio chunk transcription (`WhisperSpeechProvider`, **Local Whisper**, `simulated=False`). See [LOCAL_SPEECH_SETUP.md](./LOCAL_SPEECH_SETUP.md) for chunking and privacy details.

### Model cache & offline verification

- Local Hugging Face cache: `~/.cache/huggingface/hub/models--Systran--faster-whisper-small`.
- Set `WHISPER_LOCAL_FILES_ONLY=true` in `apps/server/.env` so runtime startup requires zero internet once cached.
- Verified synthetic benchmark on this machine (16-core Intel i5-13450HX, CPU `int8`, `local_files_only=True`, synthetic `espeak-ng` speech fixture `fixtures/lecture/electric-circuits-synthetic.wav` — **not** a claim of live microphone accuracy):
  - Audio duration: `5.72 s` | Model load: `0.58 s` | Transcription: `1.09 s` (`RTF ≈ 0.19`).

---

## 3. ULR and Local OCR (`tesseract` + `pymupdf`)

- Every uploaded PDF is preserved untouched on disk (`GET /files/{id}`).
- PyMuPDF extracts selectable text, font structure, tables, equations, and page boundaries; **only** scanned pages (`< OCR_MIN_CHARS` with embedded images/drawings) run local Tesseract OCR (`eng` default, optional `hin` or `eng+hin`), cached in SQLite `page_ocr_cache`.
- Install Tesseract & language packs on Fedora/Debian:

  ```sh
  sudo dnf install tesseract tesseract-langpack-eng tesseract-langpack-hin
  tesseract --list-langs
  ```

- See [ULR_AND_OCR.md](./ULR_AND_OCR.md) for the ULR JSON schema, provenance rules, and data flow.

---

## 4. DiagramVoice (`preverified` / `ocr` / optional `gemini`)

- `DIAGRAM=preverified` (default, `simulated=True`): Serves fixture circuit graphs (`fixtures/diagrams/electric-circuits.json` and canonical Ohm's Law fixture `fixtures/diagrams/ohms-law.json`).
- `DIAGRAM=ocr` (`simulated=False`): Local Tesseract OCR label extraction & cross-checking; any label or edge below `DIAGRAM_CONFIDENCE_THRESHOLD=0.80` or mismatched against OCR enters the Teacher Diagram Review queue (`:8001/diagrams`).
- `DIAGRAM=gemini` (`simulated=False`, optional online vision): Requires `GEMINI_API_KEY` set only in server environment (`apps/server/.env`); falls back cleanly to local OCR when offline or unconfigured.

---

## 5. Offline Operating States & Provider Status Indicators

| State                              | Capabilities Available                                                                      | Badges Shown                             |
| ---------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------- |
| **A. LAN only (no internet)**      | Whisper live captions, ULR/OCR PDFs, local Ollama tutor, diagram verification, quiz sync    | `Local Whisper`, `Local model`, `OCR`    |
| **B. Completely offline (no LAN)** | Device-cached chapters, verified diagrams (`cached-verified`), cached answers, offline MCQs | `Cached · offline`, `Cached verified`    |
| **C. Full internet**               | Everything above plus optional configured Gemini diagram analysis & browser speech input    | `Cloud · online` / `Gemini Vision + OCR` |

---

## 6. Hardware Requirements & Troubleshooting

- **Minimum without local LLM**: Any dual/quad-core school PC, 4 GB RAM (`TUTOR=cached`, `SPEECH=whisper` or `scripted`, Tesseract OCR).
- **Recommended with local LLM (`qwen2.5:3b` / `qwen3.5:4b` Q4) + Whisper `small`**: 4+ CPU cores, 8–16 GB RAM, ~6 GB free disk.
- **Health check**: Verify active providers via `GET http://127.0.0.1:8000/api/health` and teacher speech health via `GET http://127.0.0.1:8001/api/teacher/health`.
- **If `Ollama` shows unavailable**: Verify `systemctl start ollama` or `ollama serve` is listening on `127.0.0.1:11434` and `ollama list` includes `$OLLAMA_MODEL`.
- **If `Faster-Whisper` fails on `metadata_errors`**: Confirm `av==18.1.1` (`av>=18,<19`) in `apps/server/pyproject.toml`.
- **Automated CI (no model downloads needed)**: `npm run ci` uses mocked HTTP/Whisper endpoints alongside real Tesseract/PyMuPDF and optional cached-model skips.
