# SAHA: repository intelligence and production-readiness audit

Audit date: 11 December 2026 (updated for commit `f775aef`).

**Sources read in full**

| Source | What was read |
|---|---|
| Live repository | `git clone` of every remote branch; the full check suite run on the feature branch tip |
| Handover archive | All 8 documents in `SAHA_handover.zip` (they describe `38ba647` and are stale) |
| Deck `sahaupdatedppt.pptx` | All 19 slides: text and notes, plus renders of the diagram slides |
| Report `SAHA_Final_Project_Report.pdf` | All 22 pages, including the figures on pages 5, 6 and 14 |

**Access limitation:** the GitHub REST API was refused from this workspace. CI run history, PRs and branch
protection are therefore unknown. Branch and commit data are complete from the clone.

---

## A. Repository intelligence report

### Branches

| Branch | Tip | Date (IST) | Relation |
|---|---|---|---|
| `master` (default) | `38ba647` "P7" | 11 Dec 15:48 | Handover snapshot |
| `feature/local-ai-integration` | **`f775aef` "new edit"** | 11 Dec 23:27 | **4 ahead, 0 behind**; fast-forwardable |

Commits on the feature branch above master:

| Commit | What it adds |
|---|---|
| `8c96655` P7a | Shell and motion |
| `8b07399` P8 | Teacher server and console, PIN auth |
| `982cefa` v2 | Ollama tutor |
| `f775aef` | Whisper, ULR/OCR, diagram extraction, Ohm's Law fixtures, quiz generation, DB repair (86 files, +8,281/−359) |

**Base: `feature/local-ai-integration` @ `f775aef`.** It contains everything on master, every check is green, and
it implements most of what the handover lists as "future".

### Checks on `f775aef` (clean Linux workspace)

| Check | Result |
|---|---|
| pytest | **69 passed, 1 skipped** (the real Whisper model is not cached) |
| Vitest `@saha/web` | 180 passed |
| Vitest `@saha/teacher` | 19 passed |
| ESLint, Prettier, tsc, Ruff | Clean |
| Build | OK |
| Playwright (6 tests in 4 specs) | Not run: needs local Chrome |

### Architecture

**Server** (`apps/server/src/saha_server/`)
- `app.py`: `create_student_app` on port 8000 and `create_teacher_app` on port 8001. They share one SQLite
  database in WAL mode.
- Routes in `routes/{read,student,teacher,deps}.py`. `api.py` no longer exists.
- Support modules: `auth.py`, `upload_jobs.py`, `tutor_retrieval.py`, `ulr.py`, `ulr_extractor.py`.

**Migrations** (`db.py`): `ALL_MIGRATIONS = [*MIGRATIONS(v1..v6), _repair_v6_schema (v7)]`.

| Version | Change |
|---|---|
| v5 | `chapter_ulr`, `page_ocr_cache` |
| v6 | `chapter_diagrams`, `diagram_edges` |
| v7 | A callable repair: rebuilds `diagram_labels` with `label_short` and fixes files `'shared'` |

**Providers**

| Setting | Values |
|---|---|
| `SPEECH` | `scripted` \| `whisper` |
| `TUTOR` | `cached` \| `ollama` |
| `DIAGRAM` | `preverified` \| `ocr` \| `gemini` |

**Classroom flow**
1. Teacher microphone (`useMicrophone.ts`, a WAV encoder).
2. `POST /api/teacher/sessions/{id}/audio`.
3. `WhisperSpeechProvider.transcribe_chunk`, inside `AudioLimiter`.
4. `repo.append_lines`.
5. The student server relays the new lines over `/ws/sessions/{id}`.

**Web app**
- ALO (`lib/alo`), LearnerProfile (`saha.profile`), offline bundle with `settle()` (`lib/offline/chapters.ts`).
- ConceptFlow: ruler, spacing, pronunciation.
- Reading-width setting; Accessibility page.

**Teacher console**
- Upload with job progress.
- Speech capture.
- Label and edge review.
- Insights.

### The reported `label_short` failure

- Remote `f775aef` already ships v7 `_repair_v6_schema`.
- `tests/test_db_repair.py::test_v6_repair_migration_preserves_data_and_is_idempotent` covers the repair.
- A database at version 6 without `label_short` means the shipped v4 never created it, so this is a drifted
  local schema.
- **Most likely cause:** the local checkout is behind `f775aef`, or the server has not been restarted since the
  update. The directive makes Claude Code verify this, back up with the SQLite backup API, audit every table for
  drift, and add v8 only if new drift exists.

---

## B. Branch comparison

| Area | master `38ba647` | feature `f775aef` | Keep |
|---|---|---|---|
| Student shell | Top navigation | Sidebar, rail, tab bar, grid, ProfileSheet, motion levels, dark theme | Feature |
| Teacher | Inside the student app, no auth | `apps/teacher`, port 8001, PIN, CSRF, job uploads, transcript edit, label and edge review, insights | Feature |
| Speech | Scripted | Scripted + Whisper (Silero VAD, limiter, microphone capture, relay) | Feature |
| PDF | pypdf + chunks | PyMuPDF ULR + Tesseract OCR cache | Feature |
| Diagrams | 1 preverified fixture | + Ohm's Law fixture, OCR/Gemini extraction, edge verification, O/V keys | Feature |
| Tutor | Browser cached answers | + OllamaTutor, server retrieval, injection sanitising, diagram context | Feature |
| Quiz | Fixture | + ULR-generated fallback (no approval), local-LLM generator (not wired in) | Feature, then gate |
| DB | v3 | v7, including the drift repair | Feature |
| Tests | 151 / 30 / 2 | 199 / 69 / 6 | Feature |

---

## C. Feature status matrix

| Feature | Status | Evidence | Remaining work |
|---|---|---|---|
| Shell, profile sheet, motion, onboarding fix | Working | `components/shell/*`, `ProfileSheet.tsx`, `e2e/p7a.spec.ts` | Guided/quick/custom onboarding (report §5) |
| Five pathways | Working | `lib/pathways.ts`, `Pathways.test.tsx` | — |
| LAP three levels | **Missing** | `stores/settings.ts` has one `overrides` map | Lesson and session layers |
| ALO | Partial | `lib/alo/index.ts` | Lesson, task and feedback inputs; the 5 report rules with reasons |
| ULR | Working; needs hardening | `ulr.py`, `ulr_extractor.py`, `test_ulr_ocr.py` | Content review UI, MathML, real heading markup |
| OCR (Tesseract) | Working where the binary exists | Subprocess plus cache | **Missing in Docker image**; needs testing on real scans |
| Student upload | **Missing** | Teacher upload only | Report core workflow; build behind a flag |
| DiagramVoice navigation | Working | `DiagramVoice.tsx`, tests | Unify the two warning strings |
| Ohm's Law verified graph | Working (fixture) | `fixtures/diagrams/ohms-law.json` | — |
| Diagram extraction (OCR) | Implemented; needs real-figure validation | `providers/diagram.py` | Evaluation script |
| Gemini vision | Implemented, opt-in | `_call_gemini_vision` | Default `gemini-2.5-flash`; Google steers new projects to newer models |
| Captions over the LAN | Working | `sessions.py`, tests | Load test |
| Whisper | Implemented; **needs hardware validation** | `WhisperSpeechProvider`, `test_whisper_speech.py` (real-model test skipped) | Run on the synthetic WAV and a real microphone |
| Audio privacy | Partial | Opt-in per chunk, but server `ALLOW_AUDIO_RETENTION=true`, no expiry | Default off, retention job, delete |
| Tutor retrieval and citations | Working | `tutor_retrieval.py` | Require a citation on every sentence |
| Local LLM | Implemented; **mock-only** | `OllamaTutor` | `think:false`, semaphore, tags cache, real smoke test and benchmark |
| SAHA Voice agentic tools | **Missing** | No tool code | Bounded allowlisted tool loop |
| Voice input | Browser online only | `VoiceQuestion.tsx` | Push-to-talk through server Whisper |
| ConceptFlow | Mostly working | `ConceptFlow.tsx` + tests | Grounded vocabulary, summary first |
| VisionAdapt | Mostly working | Magnifier, reading width | 400% reflow test, enlarged labels check |
| Smart Practice grading and sync | Working | `quiz.py`, `routes/student.py` re-mark | — |
| Quiz generation | Partial (**ungated**) | `chapter_questions_for` serves ULR questions automatically | Teacher approval; wire the LLM generator in |
| Offline PWA and sync | Working | `lib/offline/*`, MVP e2e | Mode indicator; tests for modes A, B, C |
| Teacher auth | Working (shared PIN) | `auth.py`, `test_auth.py` | Named accounts only if the team wants them |
| Health and observability | Partial | `/api/health` providers only | Live/ready endpoints, JSON logs, request IDs |
| Backup and restore | **Missing** | — | Scripts and a round-trip test |
| Deployment | Partial | Dockerfile + compose | Tesseract in the image, host-gateway, systemd, proxy and TLS |
| Production profile | **Missing** | — | `SAHA_ENV=production` refuses silent demo providers |

---

## D. Architecture and production-readiness assessment

### Definite problems (verified in code)

1. **Generated quiz questions reach students with no teacher review.** `routes/deps.py::chapter_questions_for`
   serves ULR-generated questions whenever no fixture exists.
2. **Audio retention is on by default on the server.** `.env.example` and `config.py` set
   `allow_audio_retention=True`. There is no expiry or deletion. The report requires no raw-audio retention by
   default.
3. **Docker image has no Tesseract.** OCR is therefore silently unavailable in school-server mode.
4. **Ollama on Linux is unreachable from Docker.** Compose uses `host.docker.internal` without a host-gateway
   entry.
5. **OllamaTutor:**
   - no `think: false` (Qwen3.5 tags support thinking);
   - no concurrency control;
   - `/api/tags` is called on every question;
   - an uncited sentence can pass.
6. **Upload jobs live only in memory.** Jobs are lost on restart, and orphaned temporary files are not cleaned
   up.
7. **No readiness endpoint, structured logging, request correlation or backup tooling.**
8. **Nothing stops demo providers in production.**
9. **Gemini default model.** Google's deprecations page tells new projects to use 3.5 Flash-Lite or 3.8 Flash,
   but `config.py` defaults to `gemini-2.5-flash`.
10. **Two unverified-warning strings exist** (`UNVERIFIED_WARNING`, `EXACT_UNVERIFIED_WARNING`).
11. **README MVP table** still describes speech as only scripted.

### Recommendations (judgement calls, not defects)

- Single shared teacher PIN: fine for one school; named accounts later.
- Keep BM25 rather than adding a vector store. The report suggests pgvector/Chroma, but BM25 plus citation
  validation suits the small, page-cited corpus.
- Keep the two-process, one-database design. The report's single-backend idea is satisfied on one host.

### Report and deck reconciliation

| Report/deck commitment | Code |
|---|---|
| Student-first self-learning upload (report §3–4, deck slides 12–13) | Teacher upload only → add behind `STUDENT_UPLOADS` |
| Guided, quick and custom onboarding (report §5) | Pathway picker + skip |
| Three preference levels (report §4, deck slide 7) | Missing |
| ALO's 5 rules, content-aware (report §6, deck slide 8) | Pathway-driven rules only |
| DiagramSense pipeline + Ohm's Law (report §7, deck slides 10–11) | Implemented; the real-figure path is unvalidated |
| SAHA Voice with tools; push-to-talk (report §10, deck slide 14) | Tools missing; push-to-talk via browser STT only |
| Evidence types: source, deterministic, generated, uncertain (report §11) | Not surfaced |
| Teacher review console (report: "Later") | Already exists |
| Classroom captions (report: "potential future") | Already exists with Whisper |
| Non-goals: wake word, diagnosis, retraining, live ISL, tactile Braille | Respected; keep respecting them |

Naming: the report calls the diagram module **DiagramSense**, while the code and deck call it **DiagramVoice**.
Pick one for public material.

---

## F. Remaining blockers

**Team decisions made on 12 Dec 2026** (now in the directive, §0)
- Student uploads: **on** by default, with OCR, translation into English, read-aloud and analysis.
- Pointer narration (mouse and touch announcements).
- Classroom Record → transcript → notes; students may record unless the teacher turns it off.
- Experimental sign view. Default **ISL**; ASL is selectable. It is labelled machine-generated and is not an
  interpreter.
- Local Qwen 3.5 4B is the default. Grok is optional; its key is entered in the **teacher console** and kept
  encrypted on the server.

**Team decisions still open** (safe defaults are built into the directive)
- Sign lexicon content: who records or licenses the word clips. The default ships fingerspelling only.
- Whether to use sign.mt, which is licensed CC BY-NC-SA 4.0 (non-commercial).
- Named teacher accounts: default stays the shared PIN.
- Gemini: off unless a key is supplied.
- Module name: DiagramVoice or DiagramSense.

**Hardware (Claude Code measures these locally)**
- RAM/CPU/GPU decide whether the local LLM is `qwen3.5:4b-q4_K_M`, `qwen3.5:2b`, or blocked.
- Whisper real-time factor.
- A working microphone.

**Credentials**
- `GEMINI_API_KEY`, only if Gemini is wanted.

**Validation by Deaf signers**
- Required before the sign view is relied on.

**Validation by real people**
- Screen-reader users (NVDA, TalkBack, VoiceOver), learners with dyslexia and low vision, teachers.
- Required before any claim of effectiveness.

**Access**
- No GitHub API: CI history is unknown.
