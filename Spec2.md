# SAHA: Claude Code master directive (production completion)

> **Supersedes** the earlier directive written against `982cefa`. The current base is `f775aef`.

You are working inside the SAHA repository at `~/Documents/VsCode/SAHA` on Fedora Linux.

SAHA is an offline-first, preference-adaptive, accessible learning platform by Team Orbis. Its tagline is
"One lesson. Different ways to learn."

Your job is to **finish the existing product** and harden it for a real Linux school server:

- Preserve working code. Do not rebuild it.
- Make real code changes, run the tests, and fix whatever breaks.
- Continue through all phases without waiting for approval between them.
- Stop and ask only for the irreversible actions listed in §2.

This directive is based on:

- a full audit of `github.com/ayushv7/SAHA` on 2026-12-11, with every check run on a clean machine;
- the team's handover notes, which describe `38ba647` and are **stale**;
- the 19-slide deck;
- the 22-page final report.

**The code is the source of truth.** If this directive and the code disagree, verify, record the difference in
`docs/STATUS.md`, and follow the code unless it is clearly a defect.

---

## 0. Team update, 12 Dec 2026: new required features (read this first)

The team added five requirements. They are **mandatory product scope**. Build them after Phase 1 (the database
repair) and before the remaining hardening phases. All of them run on **local AI by default**: Ollama
`qwen3.5:4b` (reported installed on the developer machine; verify with `ollama list` and `ollama show
qwen3.5:4b`), faster-whisper, Tesseract, and the browser's built-in speech.

A cloud model (xAI Grok) is an **optional, opt-in** provider configured by the school (§0.6). It is never a
silent fallback.

### 0.1 Pointer narration ("hear what's under the mouse")

**Goal:** a blind or low-vision learner who moves a mouse, trackpad or finger hears where they are. For example:
"Button, Take the quiz", "Heading level 2, Ohm's law", "Link, Diagrams", "Paragraph: Current only flows in a
closed loop…", "Region: Ask about this chapter".

**Implementation** (web app; `packages/ui` if the teacher console needs it too):

- **New setting:** `pointerNarration: 'off' | 'on'` in the LearnerProfile.
  - Default: on for the Non-visual pathway; off otherwise.
  - Add an ALO support `pointer-narration` with a reason.
  - A global shortcut toggles it (e.g. `Alt+Shift+P`, chosen so it does not collide with NVDA or JAWS keys).
  - The toggle is announced.
- **Hook `usePointerNarration`, mounted once in `AppShell`:**
  - Listen to `pointerover`/`pointermove`, throttled to ~150 ms, plus `focusin`.
  - Find the nearest meaningful element: interactive roles, headings, landmarks, list items, table cells, images
    with alt text, DiagramVoice nodes, caption lines and paragraphs.
  - Compute its **accessible name and role** with `dom-accessibility-api` (`computeAccessibleName`,
    `getRole`). Do not hand-roll this.
  - Speak "role, name, state" (pressed, expanded, checked, disabled, current page) through the existing
    `lib/speech/engine.ts`.
  - Announce once per new element after a short dwell (~250 ms, configurable). Cancel speech when the pointer
    leaves.
  - Long paragraphs: speak the first sentence, then "press Enter to read more".
  - Optional soft earcon (reuse `lib/diagram/sound.ts`) when the pointer crosses into a new landmark.
- **Touch: "explore by touch".** Single-finger drag announces; double-tap activates the last announced element.
  This mode only applies inside the narration mode, and is toggled in settings.
- **Over a DiagramVoice node:** announce through DiagramVoice's existing describe logic, including the
  unverified warning and spatial audio, so mouse and keyboard users get identical information.
- **No double speech:** many blind users already run a screen reader.
  - Add the setting text "Turn off if you use NVDA, JAWS, VoiceOver or TalkBack."
  - Never put pointer announcements into `aria-live`.
  - Respect the speech rate and voice settings.
  - "Stop" (Escape) silences.
- **Tests:**
  - unit tests for element selection, name and role computation, throttling and dedupe;
  - Vitest component tests on Home, Chapter, Quiz and DiagramVoice;
  - an e2e test that hovers three elements with a mocked `speechSynthesis` spy and asserts the spoken strings;
  - axe stays clean.

### 0.2 Student document upload: OCR, translate to English, listen, analyse

**Goal:** a student uploads their own PDFs, textbooks, photos of pages, or DOCX/TXT files. SAHA reads them,
**translates non-English content into English**, reads them aloud, and analyses them (summary, key terms,
questions, tutor Q&A). The original is always kept.

This replaces the `STUDENT_UPLOADS=false` default in §7.2. **Student uploads are now on by default**, with every
safeguard from §7.2:
- device-token ownership;
- rate limit, size limit, magic bytes;
- retention;
- teacher bulk delete.

**Pipeline:** reuse `ulr_extractor.py`, `upload_jobs.py` and the job progress UI. Each step is recorded in
provenance.

1. **Extract.**
   - PDF: PyMuPDF text, then Tesseract OCR for image-only pages.
   - Images (PNG/JPEG): Tesseract.
   - DOCX: `python-docx`, added only if its wheel works on Python 3.14.
   - TXT/MD.
2. **OCR languages:**
   - Detect the installed Tesseract language packs (`tesseract --list-langs`).
   - The student can pick the document language, or "Auto". Auto uses Tesseract `osd` script detection, then the
     matching pack.
   - Report missing packs with the exact install command: `sudo dnf install tesseract-langpack-hin` (Fedora), or
     the Debian package in Docker.
3. **Vision fallback:** for pages where Tesseract confidence is below `OCR_UNCERTAIN_CONFIDENCE`, or the script
   is unsupported, optionally send the page image to **local `qwen3.5:4b` vision** through Ollama `/api/chat`
   with a base64 `images` field.
   - Verify that `ollama show qwen3.5:4b` lists the vision capability first.
   - Mark these blocks `method: "local-vision-ocr"`, `needs-review`.
4. **Language detection** per block: use the Tesseract script plus a lightweight detector (e.g. `langid` or
   `lingua`, only if it has wheels for Python 3.14). Otherwise ask the local model to classify, with a strict
   enum output.
5. **Translation to English** with local Qwen through a new `TranslationProvider` Protocol
   (`providers/translation.py`):
   - `OllamaTranslator` is the default; `GrokTranslator` is opt-in (§0.6).
   - Translate block by block, keeping block ids, page numbers and equations/numbers unchanged.
   - Validate that numbers, units and formulas in the source appear in the output; on mismatch, mark
     `needs-review`.
   - Store the translation as a **derived** layer next to the original (`derived: true`, `translated_from:
     "<lang>"`).
   - The UI shows English by default with a one-click "Show original" per paragraph, labelled
     "Machine-translated by local AI — check important facts against the original."
6. **Listen:**
   - Read aloud the English (or original) text with the existing read-along: word highlighting, ConceptFlow,
     Listen view.
   - **Optional server TTS** with Piper (`TTS=piper`):
     - generates a downloadable audio file per section for offline listening;
     - check each voice's model-card licence;
     - only install voices whose licence allows the school's use;
     - `TTS=browser` is the default.
7. **Analyse:**
   - Run the student document through the same ULR, BM25 index and `OllamaTutor`/SAHA Voice path as teacher
     chapters: summary first, key terms, step-by-step explanations and practice questions (validated as in
     §10.4).
   - Everything is cited to the student's own document pages.
   - Personal-document questions do not need teacher approval, because they are private study aids. Label them
     "AI-generated practice — check with your teacher".
8. **Audio and video uploads** (optional, same flow): a recorded lecture (`.wav/.mp3/.m4a/.webm`) runs through
   `WhisperSpeechProvider`. Use `task="translate"` to produce English directly from other languages, or
   transcribe then translate. The result is saved as a transcript plus notes (§0.3).

**Where it lives:**
- Student server: `POST /api/student/documents`, `GET /api/student/documents`,
  `GET /api/student/documents/{id}` (job status and ULR), `DELETE /api/student/documents/{id}`.
- Writes are limited to the owning device token.
- Web app: a new "My documents" area under Self-Learning, with upload (drag-and-drop plus a keyboard-accessible
  file input), progress announced politely, and an accessible results view.
- Offline: processed documents are saved into IndexedDB like chapters, so reading and listening work offline.
  Asking the local model needs the school server; show this honestly (mode B).
- **Tests:**
  - English PDF;
  - scanned Hindi page (skip if `hin` is missing);
  - image upload;
  - DOCX;
  - translation number-preservation validator;
  - ownership isolation;
  - deletion;
  - tutor answers citing the student's document;
  - mocked Ollama for CI;
  - a real-model smoke test recorded in `docs/benchmarks/`.

### 0.3 Classroom "Record" → transcript → notes

**Goal:** in the Classroom section, a **Record** button captures the teacher's speech, transcribes it with local
Whisper, and saves **structured notes**.

**Two entry points, one pipeline:**
- **Teacher console (`LiveClass.tsx`):** "Record class notes" alongside live captions. It reuses `useMicrophone`
  and `POST /api/teacher/sessions/{id}/audio`.
- **Student app, Classroom section:** "Record this lesson" for when a teacher is not running a SAHA session.
  - Push to start and stop.
  - A persistent recording indicator.
  - The text "Ask your teacher before recording."
  - It is enabled only if the teacher console setting `STUDENT_RECORDING_ALLOWED` is on (default **on**, the
    team's choice; teachers can turn it off).
  - Audio is chunked to the student server and transcribed by the same `AudioLimiter`-guarded
    `WhisperSpeechProvider`.
  - The result belongs to the student's device token.

**Notes generation** (new `notes.py`, `NotesProvider` Protocol, default local Qwen):
- Input: the final transcript lines, plus the chapter ULR if linked.
- Output (strict JSON schema): title, sections with headings, key points, definitions, formulas, examples,
  questions to review, and action items ("homework mentioned").
- Every point carries `source_line_seqs`. The validator rejects points whose cited lines do not support them
  (the same term-grounding approach as `tutor_retrieval.py`).
- Notes are **derived** and labelled "AI notes from the recording — check against the transcript".
- The transcript is always shown next to them, with timestamps.
- Notes can be translated (§0.2), read aloud, used for the tutor and quizzes, and exported (Markdown/PDF).
- **Raw audio is deleted after successful transcription** unless the retention opt-in (§5.3) is on.
- **Storage:** a new migration with `notes(id, owner_kind teacher|student, owner_ref, session_id?, chapter_id?,
  title, json, created_at, model, status)`.
  - Teacher notes attach to the chapter and are visible to students.
  - Student notes are private to the device token.
- **Tests:** synthetic WAV → transcript → mocked-model notes → validator → saved → visible to the right owner;
  ungrounded notes rejected; audio deleted.

### 0.4 Live speech → sign language (experimental, honestly labelled)

**Goal:** during a live class, and for transcripts and notes, show the teacher's words as sign language.

**Honesty constraint:** current machine-generated signing is research-grade. It is not a substitute for a
qualified interpreter, and Deaf learners must not be told it is a translation they can rely on. Therefore:

- **Name and label it "Experimental sign view (machine-generated) — may be inaccurate."**
- Update SPEC.md, README and the Accessibility page.
- Never call it an interpreter or a translation.
- Keep the curated pre-recorded clip slot (`IslSlot.tsx`) as the trusted path.

**Settings**
- `SIGN_LANGUAGE: isl | asl` (teacher console; student override).
- **Default `isl`**, because SAHA targets Indian schools and ASL is a different language. `asl` is supported for
  the team's request.

**Pipeline** (new `providers/sign.py`, a `SignRenderer` Protocol):

1. **Source text:** finished caption lines only (from Whisper or scripted), never partials. Delay by one line to
   keep it stable.
2. **Gloss:** local Qwen converts English into a sign-language gloss sequence (ISL or ASL word order) using a
   strict JSON schema, `[{gloss, fingerspell: bool}]`.
   - Glosses not in the lexicon are fingerspelled. This uses the ISL two-handed or ASL one-handed alphabet
     assets, depending on the setting.
   - Label the gloss as machine-generated.
3. **Render**, with providers in this order:
   - **a) `LexiconClipRenderer` (default):** plays a sequence of short clips or pose files from
     `data/sign_lexicon/<lang>/`. It ships with **fingerspelling only**. The school or team adds word clips.
     - Ship a teacher-console "Sign lexicon" page to upload, verify and assign a clip to a gloss (teacher-verified
       state).
     - Do **not** scrape or bundle dictionary videos without a licence that allows it. Check the licence of any
       ISL/ASL dataset before use and record it in `docs/THIRD_PARTY.md`.
   - **b) `SignMtRenderer` (optional):** integrates the open-source sign.mt pipeline (text → SignWriting → pose
     → avatar), which supports offline use.
     - Its licence is CC BY-NC-SA 4.0 (non-commercial).
     - Check which signed languages its released models actually cover before wiring it in, and record the
       licence decision.
     - Disabled by default.
4. **UI:** a resizable "Sign view" panel in the student live-caption page and the transcript view, with:
   - play/pause, speed (0.5–1.5×), "show gloss text";
   - a clear experimental label;
   - an a11y-friendly layout (it never covers captions).
   - It respects Motion = Off by showing still keyframes with gloss text instead of animation.
   - ALO support `sign-view` for the Deaf & HoH pathway, default **off** until the learner enables it (a reason is
     shown).
5. **Tests:**
   - gloss schema validation;
   - fingerspelling fallback for unknown words;
   - only final lines are rendered;
   - Motion Off;
   - the label is always present;
   - the lexicon upload is teacher-protected.
6. **Validation:** record in `docs/STATUS.md` that quality is **unvalidated** until Deaf signers review it.

### 0.5 Model and provider configuration for these features

| Capability | Default (local) | Optional |
|---|---|---|
| LLM: tutor, translation, notes, gloss | Ollama `qwen3.5:4b` (`think:false`, semaphore, see §8.1) | Grok (opt-in) |
| Vision OCR fallback | Ollama `qwen3.5:4b` vision (if the capability is listed) | Grok vision, only if the chosen Grok model supports images; opt-in |
| Speech to text | faster-whisper `small` int8 + Silero VAD | — |
| Text to speech | Browser `speechSynthesis` | Piper on the server |
| OCR | Tesseract with installed language packs | — |
| Sign rendering | Lexicon clips + fingerspelling | sign.mt (licence-gated) |

- Install only what is missing, after the resource checks in §2.
- One Qwen model serves all LLM tasks. **Do not pull additional LLMs** unless `qwen3.5:4b` fails a task's
  validation tests; record why if you do.
- **Concurrency:** all LLM tasks share one Ollama semaphore with priorities. Interactive tutor questions come
  before background notes, translation and gloss jobs, so live use stays responsive. Background jobs go through
  the persisted job store (§5.4).

### 0.6 Grok API key (optional cloud provider)

- **Where:** a **teacher console** settings page, "AI providers", on port 8001, behind PIN and CSRF. **Not in the
  student app.** A key typed into a student browser can be read by anyone using that device, and the browser
  must never call cloud APIs directly.
- **Storage:**
  - Server-side only, in SQLite.
  - **Encrypted** with a key from `SAHA_SECRET_KEY`. Use `cryptography` Fernet; generate the secret on first run
    into `data/secret.key` with mode `0600` if the env var is unset.
  - The API only ever returns `configured: true` and the last 4 characters.
  - Never logged. Teachers can clear it.
  - Environment variable alternative: `XAI_API_KEY`.
- **Provider:**
  - `GrokProvider` calls the OpenAI-compatible xAI endpoint (base URL `https://api.x.ai/v1`, configurable).
  - Model ids change often: list them with `GET /v1/models` and let the teacher pick. Do not hardcode a model
    name.
  - Timeouts, retry with back-off, and graceful **degraded** status.
- **Use rules:**
  - Per-feature toggles (tutor, translation, notes, vision OCR, sign gloss), all **off by default**.
  - Local Qwen stays the default.
  - A feature uses Grok only when its toggle is on **and** the request is explicitly marked cloud-allowed.
  - Every output is labelled "Cloud · online (Grok)".
  - **No silent fallback** in either direction (local → cloud or cloud → local); failures are shown.
- **Privacy:**
  - Before the first enable, show a disclosure: student documents, transcripts or questions will be sent to xAI.
    The school is responsible for consent for minors.
  - Record the enable event (who, when; no content).
- **Tests:**
  - key encryption round trip;
  - the key is never present in any API response or log (grep captured logs);
  - toggles default off;
  - the cloud label is shown;
  - the mocked xAI endpoint returns OpenAI-format responses;
  - errors produce a degraded state.

### 0.7 Acceptance additions for these features

| # | Criterion | Type |
|---|---|---|
| N1 | With pointer narration on, hovering a button, heading, paragraph and DiagramVoice node speaks role + name (+ state); no announcements when off; Escape silences | A (e2e with speech spy) + U |
| N2 | A student uploads an English PDF, a scanned non-English page and a photo; gets English text with "Show original", read-aloud, summary, key terms, cited Q&A and practice questions; offline reading works | A (mocked model) + H (real Qwen, real scan) |
| N3 | Translation keeps every number, unit and formula or flags the block | A |
| N4 | Record → Whisper transcript → grounded notes saved; raw audio deleted; notes cite transcript lines | A (synthetic WAV) + H (real microphone) |
| N5 | Sign view shows only finished lines, falls back to fingerspelling, carries the experimental label, respects Motion Off | A |
| N6 | Grok key is stored encrypted, never returned or logged; cloud features are off until toggled; outputs are labelled | A |
| N7 | All of the above run with **no internet** using local Qwen, Whisper, Tesseract and browser TTS | H |

---

## 1. Verified starting state (do not re-derive; re-verify quickly)

### Branches

| Branch | Tip | Notes |
|---|---|---|
| `master` | `38ba647` | "P7". The handover snapshot. |
| `feature/local-ai-integration` | **`f775aef`** | "new edit", 2026-12-11 23:27 +0530. **4 ahead of master, 0 behind.** |

Feature-branch commits on top of master:

1. `8c96655` P7a
2. `8b07399` P8
3. `982cefa` v2
4. `f775aef` new edit

**`feature/local-ai-integration` is the development base.**

### Checks on `f775aef` (clean machine)

| Check | Result |
|---|---|
| pytest | 69 passed, 1 skipped (real Whisper model not cached) |
| Vitest `@saha/web` | 180 passed |
| Vitest `@saha/teacher` | 19 passed |
| ESLint, Prettier, tsc, Ruff | Clean |
| Build | OK |
| Playwright (`e2e/{mvp,pathway,p7a,p8}.spec.ts`, 6 tests) | Not run; needs local Chrome |

### Already implemented: SKIP, except the hardening named later

**Student app (`apps/web`)**
- Sidebar folding to a rail, drawer, phone tab bar, 12-column grid up to 1360 px, resizable chapter panes.
- ProfileSheet with live preview.
- Motion setting Full/Reduced/Off.
- QR onboarding fix.
- Dark theme.
- Accessibility page (`routes/AccessibilityPage.tsx`).
- Reading-width setting.
- ConceptFlow: reading ruler, spacing, pronunciation, explanations.
- Chapter bundle loads with `settle()`, so one failing endpoint (diagrams, tutor or quiz) does not block reading
  (`apps/web/src/lib/offline/chapters.ts`).

**Teacher console and teacher server**
- `apps/teacher` and port 8001.
- argon2 PIN, httpOnly SameSite=Strict cookie, CSRF, login back-off, reset CLI.
- Upload with an async job and progress: `upload_jobs.py`, `GET /api/teacher/chapters/jobs/{id}`.
- File sharing, transcript correction.
- Label **and edge** review: `POST .../diagrams/{ch}/{d}/edges/{edge}/verify`.
- Diagram analysis: `POST .../chapters/{id}/diagrams/analyze`.
- Aggregate insights.

**Classroom speech**
- `SPEECH=whisper` → `WhisperSpeechProvider` (`providers/speech.py`): faster-whisper, Silero VAD
  (`vad_filter=True`), `local_files_only`, `AudioLimiter` (semaphore plus queue).
- Teacher microphone: `apps/teacher/src/lib/useMicrophone.ts`, `SpeechCapture.tsx`, `wavEncoder.ts`.
- Audio arrives through **HTTP chunk upload** at `POST /api/teacher/sessions/{id}/audio`.
- Lines go into SQLite; the student server relays them (`sessions.py`).
- `ScriptedLecture` is preserved.
- Synthetic test audio: `fixtures/lecture/electric-circuits-synthetic.wav`.
- Benchmark script: `scripts/benchmark_whisper.py`.
- Setup guide: `docs/LOCAL_SPEECH_SETUP.md`.

**ULR and OCR**
- `ulr.py` holds the models: sections, objectives, text blocks, equations, tables, figures, diagram components,
  relationships, questions, provenance with bounding boxes.
- `ulr_extractor.py` (PyMuPDF text and tables, Tesseract via subprocess for scanned pages, page OCR cache).
- Migration v5: `chapter_ulr`, `page_ocr_cache`.
- Setup guide: `docs/ULR_AND_OCR.md`.

**DiagramVoice**
- `DIAGRAM=preverified|ocr|gemini` (`providers/diagram.py`).
- OCR cross-check with a 0.80 review threshold.
- Edge `verified` and `confidence` fields; migration v6: `chapter_diagrams`, `diagram_edges`.
- Canonical **Ohm's Law** fixture (`fixtures/diagrams/ohms-law.json` + `fixtures/chapter/ohms-law.pdf`):
  - battery, R1 and voltmeter are verified;
  - the ammeter (confidence 0.62) and its two edges are unverified.
- The parallel-circuit fixture is preserved.
- O/V keys in `DiagramVoice.tsx`.

**Tutor**
- `OllamaTutor` with server-side BM25 and citation validation.
- Untrusted-passage sanitising.
- Verified-only diagram context.
- Cached answers.

**Smart Practice**
- `quiz.py`: fixture bank, then `generate_ulr_questions` as the fallback (served automatically).
- `generate_local_llm_questions` exists.
- `QuizQuestion.origin` ∈ `verified-fixture | generated-ulr | generated-local`.

**DB repair**
- Migration **v7** = `_repair_v6_schema` (a callable migration in `db.py`).
- It rebuilds `diagram_labels` with `label_short`, keeping every row (via `canonical_short_label`), and repairs
  files `'shared'`.
- Tested in `tests/test_db_repair.py`.

**Hygiene already done**
- CI triggers on `[master, main]`.
- SPEC.md has 64 lines.
- PWA background colour is `#F8F6F1`.
- `av>=18,<19` and `pymupdf>=2.2` are in pyproject; the lock has av 18.1.1, faster-whisper 1.2.1, pymupdf 2.2.

### Verified gaps: THIS is the work

1. Classroom capture streams no partials, and it is unproven on real hardware.
2. **No agentic tools** anywhere: `search_lesson`, `explore_diagram` and the rest do not exist.
3. **OllamaTutor hardening is missing:**
   - no `think: false`;
   - no concurrency limit;
   - `/api/tags` is called on every question;
   - a sentence with no citation can pass;
   - there is no `demo` origin;
   - the default is `qwen2.5:3b`.
4. **LAP preference levels are missing** (saved, lesson-specific, temporary session). The report's
   guided/quick/custom onboarding is also missing.
5. **ALO inputs are incomplete:** no lesson structure, current task, session feedback or conflict-rule reasons
   (report §6 lists 5 rules).
6. **Generated quizzes reach students without teacher approval.** `generate_local_llm_questions` is not wired
   in.
7. **Privacy default:** `ALLOW_AUDIO_RETENTION=true` on the server (the browser opt-in defaults to false). There
   is no retention expiry and no deletion path.
8. **Gemini default:** `GEMINI_MODEL=gemini-2.5-flash`. Google now tells new projects to use 3.5 Flash-Lite or
   3.8 Flash. Verify against the official deprecations page and make the model configurable with a current
   default.
9. **Deployment:**
   - the Dockerfile installs **no Tesseract**, so OCR is unavailable in Docker;
   - compose lacks `extra_hosts: host-gateway` for Ollama;
   - no reverse proxy, TLS, systemd, backup/restore, update or rollback.
10. **Observability:** no liveness/readiness endpoints, no structured logs, no request IDs, no provider-health
    detail.
11. **Upload jobs are in memory** (`upload_jobs.py`): they are lost on restart. There is no persisted job state
    or orphan cleanup.
12. **Student self-learning upload** (a core report workflow, stages 3–5) is missing: only teachers upload.
13. **Docs drift:**
    - the README MVP table still calls speech "simulated (script)" without mentioning `SPEECH=whisper`;
    - `UNVERIFIED_WARNING` (teacher wording) and `EXACT_UNVERIFIED_WARNING` (deck wording) both exist — check
      which is spoken.
14. **No documented production profile:** simulated providers can run in production silently.

### Developer machine

**Known:**
- Fedora; Python 3.14.10; GCC 16.2.1; uv.
- Already installed: `faster-whisper==1.2.1`, `ctranslate2==4.9.2`, `av==18.1.1`.
- `WhisperModel("small", device="cpu", compute_type="int8")` initialised. Transcription was never tested
  (there was no `sample.wav`).

**Rules:**
- **Do not reinstall faster-whisper. Never upgrade PyAV to ≥19.** Run `uv sync --frozen`; do not
  `uv lock --upgrade`.
- The team reports **Ollama with `qwen3.5:4b` installed**. Verify it with `ollama list` and `ollama show
  qwen3.5:4b` (look for the vision capability). Use it; do not pull other LLMs.
- Not confirmed: Tesseract and its language packs, PyMuPDF on this machine, RAM, CPU, GPU, disk, microphone.
  Check them. Never invent values.

**Reported bug** (must be resolved first):
- `apps/server/data/saha.sqlite3` has `PRAGMA user_version = 6`, and `diagram_labels` has no `label_short`.
- `repository.py:verified_labels()` raises `sqlite3.OperationalError: no such column: label_short`, and the UI
  shows "Could not load this chapter."
- A backup exists at `data/saha_backup.sqlite3`.
- Remote `f775aef` already contains v7 `_repair_v6_schema` for exactly this.
- So either the local checkout is behind `f775aef`, or the server was not restarted on the new code, or the
  repair is not reached. Find out which.

---

## 2. Safety rules (absolute)

**Never:**
- `git reset --hard`, `git clean -fdx`, `git checkout -- <path>` over user changes, `git stash drop`, a force
  push, deleting branches, or rebasing over others' commits;
- push, open PRs or merge into `master` without asking;
- delete or overwrite `apps/server/data/saha.sqlite3`, `saha_backup.sqlite3`, `-wal`/`-shm` files, uploaded files
  or any backup;
- edit a shipped migration in `db.py`. Shipped means `MIGRATIONS[0..5]` and `_repair_v6_schema`. Only append;
- commit `.env`, secrets, API keys, model weights, real audio, `apps/server/data/` or database files.

**Model downloads:**
- Before downloading any model larger than 1 GB, check that free RAM ≥ 2× the model size and free disk ≥ model
  size + 5 GB.
- Download one model at a time. Do not download alternatives "just in case".
- If a model does not fit, mark the item **Blocked**, keep the mocks, and continue.

**Blocked optional items** (Gemini key, microphone, Tesseract `hin`, GPU) never stop independent work.

**Before any command:** check that it exists in `package.json`, `apps/server/pyproject.toml` or the scripts
folder. Do not assume.

---

## 3. Phase 0: protect work, sync, take a baseline

1. **Inspect the local state.**
   ```sh
   cd ~/Documents/VsCode/SAHA
   git status --porcelain=v1 -b; git stash list; git branch -vv; git log --oneline -6; git diff --stat
   ```
   If there are uncommitted changes, commit them unchanged to `wip/local-snapshot-<YYYYMMDD-HHMM>`, listing the
   files in the message, then switch back.
2. **Fetch and confirm.**
   ```sh
   git fetch --all --prune
   git rev-list --left-right --count origin/master...origin/feature/local-ai-integration
   git log --oneline origin/feature/local-ai-integration -5
   ```
   Confirm `f775aef`. If newer commits exist, read their diffs and update your plan.
3. **Create the working branch.**
   ```sh
   git switch -c feature/saha-production origin/feature/local-ai-integration
   ```
   Cherry-pick anything valuable from the WIP snapshot. If the local `pyproject.toml`/`uv.lock` differ from the
   branch, keep the branch's `av>=18,<19` and verify:
   ```sh
   cd apps/server && uv sync --frozen && uv pip list | grep -E '^(av|faster-whisper|ctranslate2|pymupdf) '
   ```
   It must show `av 18.x`.
4. **Read once:**
   - `CLAUDE.md`, `SPEC.md`, `DESIGN.md`, `README.md`, `docs/*.md`;
   - `apps/server/src/saha_server/{app,config,db,repository,schemas,sessions,auth,tutor_retrieval,ulr,ulr_extractor,upload_jobs,quiz}.py`;
   - `providers/*.py`, `routes/*.py`;
   - `packages/shared/src/*.ts`;
   - `apps/web/src/{stores/settings.ts,lib/alo/index.ts,lib/offline/*,lib/tutor/*,lib/diagram/*}`;
   - `apps/web/src/components/{lesson,diagram,tutor,quiz,profile}/*`;
   - `apps/teacher/src/{lib,routes,components}/*`;
   - `e2e/*`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`.

   The product documents (report, deck, handover) are requirements, not implementation facts. Keep them
   separate.
5. **Inventory the environment.** Write the results to `docs/ENVIRONMENT_REPORT.md` (no hostnames or user names).
   ```sh
   cat /etc/fedora-release; nproc; lscpu | sed -n 1,20p; free -h; df -h ~ /tmp
   lspci | grep -iE 'vga|3d'; nvidia-smi 2>/dev/null || echo "no nvidia-smi"
   python3 --version; node -v; npm -v; uv --version
   command -v tesseract && tesseract --version | head -1 && tesseract --list-langs
   command -v ollama && ollama --version && ollama list; curl -s --max-time 3 http://127.0.0.1:11434/api/tags || echo "ollama not reachable"
   ls ~/.cache/huggingface/hub 2>/dev/null | grep -i whisper; grep -n WHISPER_MODEL_PATH apps/server/.env 2>/dev/null
   pactl list short sources 2>/dev/null || arecord -l
   command -v docker podman; getenforce 2>/dev/null; systemctl --version | head -1
   ```
6. **Baseline.**
   ```sh
   npm ci
   cd apps/server && uv sync --frozen && cd -
   npm run ci
   npm run e2e
   ```
   Record the exact counts. Any failure here is **pre-existing**: record it, fix it later, and never delete it.
7. **Write `docs/STATUS.md`.** Statuses: *Implemented & verified* / *Implemented, needs hardware validation* /
   *Partial* / *Simulated* / *Missing* / *Broken* / *Blocked*.
   - Each row cites a file and a test or command.
   - Trace each feature from UI to route to provider to persistence. A UI component alone is not evidence.
   - Keep user-facing capability and the underlying AI on separate rows.
   - Update this file after every phase.

---

## 4. Phase 1: critical runtime and database repair (do first)

### 4.1 Back up before anything else

Stop both servers first. Then make a WAL-consistent copy, **not** a `cp` of a live file:

```sh
cd apps/server
ts=$(date +%Y%m%d-%H%M%S)
python3 -c "import sqlite3,sys; s=sqlite3.connect('data/saha.sqlite3'); d=sqlite3.connect(f'data/backups/saha-{sys.argv[1]}.sqlite3'); s.backup(d); d.close(); s.close()" $ts
```

- Create `data/backups/` first, and keep it gitignored.
- Run `PRAGMA integrity_check` on both the backup and `data/saha_backup.sqlite3`.
- Record each file's `user_version`, its tables and its row counts per table.

### 4.2 Diagnose the reported failure

1. Find out whether the local code contains `_repair_v6_schema`:
   ```sh
   git grep -n _repair_v6_schema
   ```
   Also confirm that the running processes were started after checkout. The `npm run dev` servers start both
   apps, and both call `Database.initialize()` in their lifespan.
2. Reproduce against a **copy** of the database, never the original:
   ```python
   from saha_server.db import Database
   Database(Path("/tmp/repro.sqlite3")).initialize()
   ```
   Then call `Repository(...).verified_labels(<sha>)`.
3. **Audit every table against the code.** Write `apps/server/scripts/schema_audit.py`. It compares
   `PRAGMA table_info` and the `CHECK` text for every table with the columns referenced in `repository.py`
   SQL and with a fresh database built from `ALL_MIGRATIONS`. It prints any drift.
4. Explain why a version-6 database lacked `label_short`, when shipped v4 creates it. The likely cause is an
   earlier local variant of v4 or v6.
   - If v7 handles every drift found, no new migration is needed. Only add regression tests.
   - If the audit finds other drift, append **v8** as a callable, idempotent, data-preserving repair. Do not
     edit v7.
   - The number comes from `len(ALL_MIGRATIONS)`. Do not hardcode it.

### 4.3 Fix and prove

- **Tests in `tests/test_db_repair.py`:**
  - a database built with the *drifted* v6 schema (no `label_short`, files without `'shared'`), filled with rows
    in every table, upgrades to the latest version with every row count preserved;
  - `label_short` is derived correctly;
  - a second `initialize()` is a no-op;
  - a fresh install reaches the same schema as an upgraded one (compare the normalised `sqlite_master`).
- **Real data:** apply the upgrade to a copy of the developer's real database first. Compare row counts. Only
  then start the real server.
- **Resilience:**
  - `GET /api/chapters/{id}` must never depend on diagram tables.
  - `GET /api/chapters/{id}/diagrams` must catch `sqlite3.Error` from the diagram queries. It logs with context
    (no raw SQL to clients) and returns an empty `DiagramSet` whose `extractor` status says it is degraded. Check
    whether `test_diagram_sqlite_failure_logs_context_and_hides_raw_sql` already covers this.
  - The web app must show the chapter with a non-blocking "Diagrams unavailable" notice. Add a Vitest test.
- **Startup guard:** add `saha-server check-db`, or `--check` on the existing CLI in `main.py`. It runs the
  schema audit and exits non-zero on drift. Document it.

### 4.4 Reliability basics

**Health endpoints**

| Endpoint | Behaviour |
|---|---|
| `GET /api/health/live` | Process is up |
| `GET /api/health/ready` | DB reachable, `user_version == len(ALL_MIGRATIONS)`, schema audit clean, files directory writable |
| `GET /api/health` | Keep it; extend each provider entry with `state: ready \| degraded \| unavailable \| simulated` and a `detail` |

Add these to both apps. Probe real providers cheaply and cache the result:
- Whisper: model path or cache present.
- Ollama: `/api/tags` lists the model.
- Tesseract: binary found and the language is installed.

**Logging**
- Use Python `logging` with a JSON formatter.
- Add a request-ID middleware (`X-Request-ID`, generated if absent, echoed in responses and logs).
- Never log learner text, questions, audio, PINs or cookies. Add a test that greps captured logs.

**Errors**
- Make error JSON consistent: `{detail, code}`.
- Every 5xx is logged with the request ID.

---

## 5. Phase 2: production configuration and honest provider states

1. **Production profile.**
   - Add `SAHA_ENV: Literal["development","test","production"] = "development"` to `config.Settings`.
   - In `production`, startup **fails** if `SPEECH=scripted`, `TUTOR=cached` or `DIAGRAM=preverified` is set,
     unless `ALLOW_DEMO_PROVIDERS=true` is set explicitly. In that case every surface keeps showing the Demo
     mode badge.
   - Required real providers are health-checked at startup. An optional provider that fails gives a
     **degraded** state, not a crash.
   - Tests cover both outcomes.
2. **Gemini.**
   - Check the current official model list and deprecations page before changing anything.
   - Set the default `GEMINI_MODEL` to a current recommended Flash model. Keep it configurable.
   - Startup warns if the configured model appears on the deprecation list.
   - Gemini is used **only** when `DIAGRAM=gemini` **and** a key is set.
   - Output is labelled "Cloud · online" and never becomes a silent fallback.
3. **Audio retention.**
   - Set the server default `ALLOW_AUDIO_RETENTION=false`.
   - Add `AUDIO_RETENTION_DAYS` (default 7, used only when retention is enabled).
   - A cleanup task (on startup and daily) deletes expired files under `settings.audio_dir`.
   - Teachers can delete a session's audio from the console.
   - Tests cover cleanup and that the default stores nothing.
4. **Upload jobs.**
   - Persist job state in SQLite (new migration).
   - On startup, mark jobs left `running` as `failed: server restarted`, and delete their temporary files.
   - Keep the in-memory store as the cache.
5. **Labels.** Every answer or caption surface must use one of these:

   | Label | Meaning |
   |---|---|
   | **Local model** | Real Ollama inference |
   | **Cached · offline** | Pre-written answer |
   | **Cloud · online** | Real cloud call |
   | **Demo** | Scripted or rule-based |
   | **Local Whisper** | Real captions |
   | **Scripted lecture (demo)** | Simulated captions |
   | **Browser speech · online** | Web Speech API |

   - Add `'demo'` to `AnswerOrigin` in `schemas.py` **and** `packages/shared/src/tutor.ts`.
   - Add a test that renders every origin.

---

## 6. Phase 3: student experience completion (LAP, onboarding, ALO)

**Do not rebuild** the shell, ProfileSheet or motion system.

### 6.1 Learner Adaptation Profile (`apps/web/src/stores/settings.ts`)

- Keep the key `saha.profile` and every existing field.
- Bump the persist version and migrate old profiles. Test it with a stored v-current profile.
- **Levels:**

  | Level | Storage |
  |---|---|
  | Saved | Persisted |
  | Lesson-specific | `lessonOverrides[chapterId]`, persisted |
  | Temporary | `sessionOverrides`, a non-persisted zustand slice cleared on reload |

  Resolution: temporary > lesson > saved > ALO default.
  - "Why this is on" names the level that won.
  - Changes apply instantly and keep the scroll and reading position. Add an e2e test.
- **Dimensions** from report §5. Add only what something consumes:
  - reading: read-aloud, highlighting, chunk size, ruler, font preference;
  - visual: scale, contrast, theme, line spacing, reading width, magnification;
  - audio: voice, speed, pause, repeat, detail level;
  - navigation: keyboard hints, landmarks;
  - diagram: overview first vs component-by-component, relationship questions;
  - learning support: vocabulary, steps, hints;
  - pace: self-paced, pause between sections;
  - communication: text input, speech input.

### 6.2 Onboarding (report §5)

- Offer **Guided** (short questions about barriers, with live previews), **Quick** (pick supports or pathways),
  **Custom** (all settings) and **Skip**.
- Ask about barriers and preferences, never about diagnosis.
- Keep the five pathways as presets that stay editable.
- `/classroom` and `/classroom/:id` must stay unblocked.

### 6.3 ALO (`apps/web/src/lib/alo/index.ts`)

- It stays pure and deterministic.
- Extend `AloInput` with:
  - `lesson` (counts of paragraph, equation, table, figure and question blocks from the ULR summary);
  - `task` (`'reading'|'diagram'|'quiz'|'tutor'|'classroom'`);
  - `sessionFeedback` (`slower`, `smallerChunks`, `moreDetail`).
- Implement the report's **five rules** as ordered rule functions, each with a plain-language reason:
  1. safety first (no flashing; reduced motion);
  2. access before decoration;
  3. preserve the learning objective (never hide original text; simplifications are offered alongside it);
  4. stack compatible settings;
  5. learner has final control (overrides win).
- Content-aware examples:
  - an equation block plus non-visual turns on spoken equation and key-term support;
  - a figure plus low-vision offers context zoom;
  - a figure plus non-visual offers DiagramVoice.
- Disabling audio keeps every other preference and offers a non-audio route.
- **No LLM output can change ALO output.** Add a test that feeds agent "suggestions" and asserts they have no
  effect.
- Unit-test every rule and every conflict in `alo.test.ts`.

---

## 7. Phase 4: ULR completion and student self-learning upload

### 7.1 ULR (already built)

**Harden, do not rewrite:**
- Equations: keep the original text. Add MathML where it can be produced deterministically from simple linear
  forms such as `V = I × R`. Otherwise leave plain text plus a spoken form, marked `needs-review`.
- Every block keeps `Provenance` (page, bbox, method, confidence, review state).
- Derived content (generated objectives, simplifications) is `derived: true` and labelled "Derived" in the UI.
- Teacher review: add a **Content review** route in `apps/teacher`:
  - a list of `needs-review` and low-confidence OCR blocks;
  - correct or confirm each one, with a protected write route;
  - re-index the chunks for the tutor after a correction. Reuse the pattern from transcript correction.
- Student view: the lesson renders ULR headings as real `<h2>`/`<h3>`, so screen-reader heading navigation
  works.
- OCR output is labelled "Read by OCR — compare with the original page". The original PDF is one click away.

### 7.2 Student uploads (report workflow stages 3–5)

- Students currently cannot upload, and the student server is read-only by design. Keep teacher uploads as the
  trusted path.
- **Superseded by §0.2:** student uploads are now **on by default** (`STUDENT_UPLOADS=true`), extended with
  translation, listening and analysis. The safeguards below still apply.
- Add **`STUDENT_UPLOADS`** (now default `true`, see §0.2). When it is true, the **student** server exposes
  `POST /api/student/lessons` for PDF or image uploads:
  - per-device rate limit;
  - size limit;
  - magic-byte check (`%PDF-`, PNG, JPEG);
  - encrypted PDFs rejected.
- Processing reuses `ulr_extractor` and the job store.
- Lessons are owned by an anonymous device token. A random 128-bit value is set as an httpOnly cookie on first
  upload, stored hashed, and contains no PII.
- These lessons are visible only to that device token. They are never shown to the class.
- A teacher can delete them in bulk. Retention is `STUDENT_LESSON_RETENTION_DAYS`.
- Tests: rate limit, ownership isolation, magic bytes, deletion.
- **Document this as a product-decision flag.**

### 7.3 Acceptance

- Selectable PDF → ULR with headings and page provenance.
- Scanned page → OCR with confidence.
- No Tesseract → original kept plus a warning. A test for this exists; keep it.
- Multiple chapters open.
- Processing time measured on the sample PDFs → `docs/benchmarks/`.

---

## 8. Phase 5: real local AI and SAHA Voice

### 8.1 Harden `OllamaTutor` (`providers/tutor.py`)

1. **Model by measured hardware.**

   | Free RAM | Model |
   |---|---|
   | ≥ 12 GB | `qwen3.5:4b-q4_K_M` (≈3.4 GB) |
   | 8–12 GB | `qwen3.5:2b` |
   | Less | Keep `TUTOR=cached` and mark the local model Blocked |

   - Run `ollama show <tag>` to confirm what the tag actually is.
   - Change the `.env.example` default only after a passing smoke test.
   - Document the choice in `docs/LOCAL_AI_SETUP.md`.
2. **Thinking off:** send `"think": false` (Qwen3.5 tags support thinking). Add a mock test on the payload.
3. **Availability cache:** keep the `/api/tags` result for 30 s, configurable. Reset it on errors.
4. **Concurrency:** use an `asyncio.Semaphore(OLLAMA_MAX_CONCURRENT=1)` with a bounded queue and wait
   (`OLLAMA_QUEUE_TIMEOUT_SECONDS`). When the queue is full, return a 503 "busy". The cached fallback is used
   only if a grounded one exists, and it is labelled.
5. **Strict grounding:**
   - **every** sentence needs a validated citation, or the tutor abstains with reason `uncovered`;
   - cap the total passage characters to fit `OLLAMA_CONTEXT_LENGTH`;
   - tests: uncited sentence; fabricated quote; out-of-set `passage_id`; prompt injection inside a passage.
6. **Follow-ups:** `follow_up_context` already exists. Bound it (last 2 exchanges, character cap) and make sure
   it is never treated as evidence.
7. **Script `scripts/benchmark_tutor.py`:** 10 fixed questions on `ohms-law.pdf` and `electric-circuits.pdf`.
   - Record load time, p50/p95 latency, peak RSS of `ollama`, abstentions and validation failures.
   - Write to `docs/benchmarks/tutor-<model>-<date>.md`.
   - If Ollama is unavailable, exit non-zero. **Never fabricate numbers.**

### 8.2 SAHA Voice agent (new: `apps/server/src/saha_server/agent.py`)

- Route: `POST /api/chapters/{id}/voice/ask` on the **student** server.
- The request carries `{question, diagram_context?, section_id?, history?}`.
- **Allowlisted tools.** They are pure functions over the repository: no shell, no network, no writes.

  | Tool | Arguments | Behaviour |
  |---|---|---|
  | `search_lesson` | `query: str ≤200`, `k ≤5` | BM25 via `tutor_retrieval.retrieve_passages`; returns ids, pages and snippets |
  | `open_lesson_section` | `section_id \| chunk_id` | Validated to exist; returns client action `{type:"open_section"}` |
  | `explore_diagram` | `diagram_id`, `node_id?` | Uses `checked_diagrams`; returns verified nodes and edges plus the **pending** list; never states unverified edges as fact |
  | `simplify_explanation` | `passage_ids ⊆ retrieved`, `mode ∈ {simpler, example, steps}` | Delegates to `OllamaTutor` |
  | `read_aloud` | `text_ref` (an answer id or chunk id; never free text) | Client action; the browser obeys only if ALO says speech is on |
  | `generate_quiz` | `topic`, `n ≤3` | Returns only approved or validated questions (§10) |

- Use Pydantic to validate arguments, with `extra="forbid"`. Reject unknown tools.
- **Maximum 4 tool calls**, and a wall-clock budget.
- Use Ollama tool-calling if the chosen model supports it. Otherwise use a JSON `next_action` schema.
- The final answer goes through the same citation validator. A diagram fact counts as "deterministically
  checked" only if it comes from a verified edge.
- Each answer shows its **evidence type**: Source-grounded, Deterministically checked, AI-generated explanation
  or Uncertain (report §11).
- **"What is connected to the resistor?" on the Ohm's Law graph** must answer battery and voltmeter, cite the
  verified graph, and say that the ammeter link cannot be verified (report §11 example).
- **Without a local model:** a deterministic keyword router over the same tools, labelled "Demo". Never call it
  agentic AI in that state.
- **Voice input:** push-to-talk only, with a visible microphone indicator and text input always available.
  - When `SPEECH=whisper` and the device can reach the school server, record a short clip and POST it to a new
    student endpoint `POST /api/voice/transcribe`. It is rate-limited, reuses `WhisperSpeechProvider` and
    `AudioLimiter`, and never stores audio.
  - Otherwise use browser Web Speech, labelled "Browser speech · online".
- **Speech output:** browser `speechSynthesis` with interrupt, pause, repeat and stop.
- **UI:** extend `components/tutor/TutorPanel.tsx`. Do not create a parallel chat. Show the tools used in a
  collapsible "How I answered" list.
- **Tests:**
  - mocked model choosing each tool;
  - invalid tool and invalid arguments;
  - loop budget exhaustion;
  - injection;
  - ALO veto of `read_aloud`;
  - the resistor question;
  - an abstention question about an unverified link.

---

## 9. Phase 6: Classroom Connect validation and gaps

Built already: microphone capture, HTTP chunks, Whisper, relay. Do not replace it.

1. **Verify the flow end to end.** Teacher console opened at `http://localhost:8001` (a secure context for
   `getUserMedia`) → Start class → Microphone → speak → captions reach a second browser on port 8000 → End class
   → transcript appears in the chapter and is indexed for the tutor.
2. **Partials.** If the student view shows nothing between chunks, show a non-announced "Listening…" status
   only. Do not fake partial text. Captions are labelled "Local Whisper · captions arrive in short chunks"; never
   "streaming".
3. **Consent and visibility:**
   - an explicit start button, a persistent recording indicator, Stop;
   - stopping the class stops capture;
   - no wake word, no background listening;
   - the retention opt-in is visible only when the server allows retention (§5.3).
4. **Load.** Write `scripts/load_classroom.py`. It opens N student WebSockets (10/30/60), injects lines, and
   measures delivery latency and failures. Results go to `docs/benchmarks/`.
5. **Real validation.**
   - Run `uv run python scripts/benchmark_whisper.py` against `fixtures/lecture/electric-circuits-synthetic.wav`
     (only if the model is cached or downloads within the resource rules). Record the real-time factor and RSS.
   - Then run a **real microphone** test.
   - Only after that may STATUS say "hardware-validated".

---

## 10. Phase 7: DiagramVoice, ConceptFlow, VisionAdapt, Smart Practice

### 10.1 DiagramVoice

Already built: navigation, audio, O/V keys, Ohm's Law fixture, OCR and Gemini extraction, edge review.

**Verify:**
- The **spoken** unverified warning uses the deck/report wording
  `'Unverified label — please confirm with a teacher or peer.'`. Unify the two constants or document why both
  exist. Update tests and e2e selectors in the same commit.
- Speech and the side panel state only verified connections. Unverified edges are announced as "pending, not
  verified".
- Report §7 navigation commands exist with keyboard and screen-reader equivalents: overview, next/previous
  component, describe component, describe connections, repeat.
- VisionAdapt context zoom keeps the overview inset and highlights adjacent components.
- Enlarged labels scale `label_short` and the hit targets.
- Teacher-verified graphs (labels and edges) appear in the offline IndexedDB bundle. Add a test.

**Evaluation:** `scripts/eval_diagrams.py` measures node/edge precision against hand-labelled JSON in
`fixtures/diagrams/eval/` (synthetic or licensed figures only). Report it as internal QA, never as user
validation.

### 10.2 ConceptFlow

Already built: ruler, spacing, pronunciation, explanations.

- Add **vocabulary**: definitions come only from defining sentences in the chapter, with a citation. Otherwise
  offer "Ask SAHA" (local model, labelled).
- "Summary first, then key ideas, then the original" (report §8). Derived summaries are labelled.
- Simplifications that change technical meaning keep the original visible.

### 10.3 VisionAdapt

Already built: text scale, contrast, reading width, magnifier.

- Add single-column reflow at 400% zoom / 320 px (WCAG 1.4.10).
- Test text resize to 200% without loss (1.4.4).
- Add a larger focus-outline option.

### 10.4 Smart Practice (`quiz.py`, `routes/deps.py::chapter_questions_for`)

**Approval gating**
- Generated questions (`generated-ulr`, `generated-local`) must **not** reach students until a teacher approves
  them. Store them in a new migration table `generated_questions(id, chapter_id, origin, json, status
  draft|approved|rejected, created_at, reviewed_at)`.
- Add a teacher route "Practice review" (approve, edit, reject).
- `chapter_questions_for` returns the fixture bank plus **approved** generated questions only.
- **Exception:** in development, with `QUIZ_AUTO_APPROVE_ULR=true`, deterministic ULR questions may be served,
  labelled "Draft — not teacher-checked".

**Generation**
- Wire `generate_local_llm_questions` behind `TUTOR=ollama`.
- Validation must check that:
  - the quote exists in the passage;
  - there are 4 distinct options;
  - exactly one answer index is in range;
  - the answer overlaps the quote's terms.

**Grading and sync**
- `/api/quiz-attempts` re-marks attempts against the same served bank and stays idempotent.
- Questions edited after attempts exist get a new id. Never re-grade history silently.

**Keep** per-answer citations, mastery, "Revise next", the 3-question focus quiz, the audio quiz and offline
grading.

**Tests:**
- unapproved questions are not served;
- approval makes them appear;
- sync re-marking works for generated questions;
- validator failures are rejected.

---

## 11. Phase 8: teacher, security and privacy

**Teacher**
- Keep the single school PIN.
- Add optional **named teacher accounts** only if the team asks (Section F of the audit). Document the PIN model
  and its limits.
- Add these routes, all behind `require_teacher` and CSRF:
  - Content review (§7.1);
  - Practice review (§10.4);
  - audio deletion;
  - student-lesson cleanup.
- Insights stay aggregate. No per-student ranking.

**Security checks** (each one tested)
- Teacher routes return 404 on port 8000 (already tested; keep it).
- Magic bytes for every upload type.
- Size limits.
- Encrypted-PDF rejection.
- Tesseract invoked only with a regex-validated language (already done; keep it).
- Agent tool allowlist.
- No secrets: `git grep -nIE "(api[_-]?key|secret|password)\s*=" -- ':!*.lock' ':!*.md'`.
- Ruff `S` rules on.
- `npm audit --omit=dev` and `uv pip check` reviewed in the report.

**`docs/SECURITY_PRIVACY.md`** covers:
- what is stored where (profile on the device; attempts, transcripts and uploads on the school server);
- no raw audio by default;
- retention and deletion;
- external processing (Gemini only for figures, only when enabled);
- minors and the institution's consent;
- logs contain no learner content.

---

## 12. Phase 9: deployment, offline validation, accessibility, release

### 12.1 Linux school-server deployment (one host, two existing services, one SQLite database: do not add servers)

**Dockerfile**
- Install `tesseract-ocr` and `tesseract-ocr-eng`. `tesseract-ocr-hin` is optional through a build arg.
- Install PyAV's runtime libraries only if the wheel needs them; verify with `python -c "import av"` inside the
  image.
- Keep Python 3.14.
- Mount the model cache as a volume: `WHISPER_MODEL_PATH`, the Hugging Face cache.

**docker-compose.yml**
- `extra_hosts: ["host.docker.internal:host-gateway"]`.
- Named volumes for data, models and backups.
- Health checks on `/api/health/ready`.
- `restart: unless-stopped`.
- Document Podman (`podman compose`) and SELinux `:Z`.

**Native install**
- `deploy/systemd/saha-student.service` and `saha-teacher.service` (uv venv, `EnvironmentFile=/etc/saha/saha.env`,
  a dedicated user, `ProtectSystem=strict`, `ReadWritePaths=` the data directory).

**Reverse proxy and network**
- Write `deploy/Caddyfile` or `deploy/nginx.conf` with TLS for real deployments, and WebSocket upgrade for
  `/ws/`.
- Document a local CA or the school's certificate, and `SECURE_COOKIE=true`.
- Firewall guidance: port 8000 open on the student LAN; port 8001 restricted to staff or localhost.

**Backup and restore**
- `scripts/backup.py`: SQLite online backup API, plus a tar of `files/`, with a timestamp and rotation.
- `scripts/restore.py`: restores into a stopped deployment and verifies `integrity_check`.
- Test a round trip in pytest.

**Updates and rollback**
- `docs/DEPLOYMENT.md`: back up → pull a tag → migrate (forward-only) → health check.
- Rollback means restoring the backup plus the previous tag.

**Monitoring**
- Health endpoints; JSON logs to journald.
- Document resource checks (`/api/health` reports model and provider states).

### 12.2 Offline modes

Add a visible mode indicator, extending `stores/network.ts`:

| Mode | Condition | What the student gets |
|---|---|---|
| A | LAN plus server plus local model | Local model |
| B | No server reachable | Device cache only: cached answers, or "Reconnect to the school server to ask the local model" |
| C | Full connectivity | Cloud features only if configured |

**Never** imply that the server model is reachable from a disconnected phone.

Playwright on the production build covers each mode: the demo switch plus `context.setOffline(true)` for the
lesson, quiz, verified diagram and queued sync.

### 12.3 Accessibility (WCAG 2.2 AA)

- axe in every Vitest page test and every e2e step. Use the existing helpers `apps/web/src/test/axe.ts` and
  `e2e/axe.ts`.
- Keyboard-only e2e journeys:
  - onboarding (all 4 routes);
  - join class;
  - chapter headings;
  - ConceptFlow;
  - DiagramVoice Ohm's Law (arrows, O, V, Enter);
  - SAHA Voice by text;
  - quiz with 1–4 keys;
  - ProfileSheet;
  - teacher reviews.
- Screenshots at 1440×900 and 390×844 of the main student and teacher screens, saved to `docs/screenshots/` and
  inspected.
- Update `docs/ACCESSIBILITY.md` and `routes/AccessibilityPage.tsx`:
  - what is automated;
  - what still needs NVDA, TalkBack and VoiceOver testing by real users;
  - known gaps.
- **Never claim user validation that has not happened.**

### 12.4 Documentation

**Update:** README (an accurate provider table including `SPEECH=whisper`, `DIAGRAM=ocr|gemini` and
`SAHA_ENV`), SPEC.md (append the new sections; never truncate), DESIGN.md, CLAUDE.md (route modules, migration
rule, honesty labels, production profile), `docs/LOCAL_AI_SETUP.md`, `docs/LOCAL_SPEECH_SETUP.md`,
`docs/ULR_AND_OCR.md`.

**Add:** `docs/PROVIDERS.md`, `docs/DEPLOYMENT.md`, `docs/SECURITY_PRIVACY.md`, `docs/BENCHMARKING.md`,
`docs/STATUS.md`.

Keep "deck/report promise" separate from "implemented".

---

## 13. Contracts that must hold after every change

**Servers**
- `create_student_app` (port 8000) is read-mostly. Student writes are limited to quiz sync, the optional student
  lessons, and voice transcription.
- `create_teacher_app` (port 8001) holds all teacher writes behind `require_teacher` and CSRF.
- One SQLite database in WAL mode. No new servers or databases.

**Data and types**
- **SQL only in `repository.py`.** Callable migrations in `db.py` are the existing exception.
- Migrations are append-only and data-preserving. Each new one gets a fresh-versus-upgrade parity test.
- `packages/shared/src/*.ts` and `schemas.py` change together; the server uses snake_case.

**Providers**
- Defaults stay deterministic for tests: `scripted`, `cached`, `preverified`.
- Real providers are opt-in through `.env`.
- `simulated` flags are truthful.
- All model calls go through FastAPI. Browsers never reach Ollama, Whisper or Gemini directly.

**Client**
- ALO is pure, deterministic and final. The LLM never overrides it.
- Learner profile under `saha.profile`, backward compatible.

**Interface**
- WCAG 2.2 AA; partial captions never announced; `<PageHeader>` plus loading, empty and error states on every
  screen.
- Paper design tokens only.
- No gradients, glass or sparkles.

**Claims**
- Never claim zero hallucinations, diagnosis, interpreter-quality sign language, tactile Braille without
  hardware, a wake-word assistant, model retraining, or offline generative AI on a disconnected phone.
- The sign view (§0.4) is always labelled experimental and machine-generated.

**Fixtures**
- Fixtures are matched by PDF SHA-256. After changing a fixture PDF, the notes or the chunker, regenerate the
  chunks (`scripts/export_fixture_chunks.py`) and the hashes, and keep `test_fixtures.py` green.

**Working rhythm**
- After each phase, run `npm run ci`, and run `npm run e2e` if routes, labels or flows changed. Fix failures,
  update `docs/STATUS.md`, commit.
- **Never delete or weaken a test** to get green.

---

## 14. Release acceptance criteria

`A` = automated test, `H` = needs real hardware, `U` = needs real users (report it as pending).

| # | Criterion | Type |
|---|---|---|
| 1 | Fresh database install reaches the latest version; schema audit clean | A |
| 2 | Drifted v6 database (no `label_short`) upgrades with all rows kept; second run is a no-op; the developer's real database copy upgrades | A + H |
| 3 | Two or more chapters (electric-circuits, ohms-law, an uploaded PDF) open; a diagram failure does not block the chapter | A |
| 4 | Real PDFs upload with magic-byte and size checks; encrypted PDFs rejected | A |
| 5 | A scanned page is OCR'd with confidence; without Tesseract the original is kept with a warning | A (H for a real scan) |
| 6 | ULR blocks keep page and bbox provenance; derived content is labelled | A |
| 7 | Each of the five pathways switches on its supports in Classroom, Chapter and Quiz | A |
| 8 | Combined preferences stack; the three levels resolve correctly; position is kept | A |
| 9 | ALO: same input gives same output; each of the 5 rules is tested; agent output cannot change it | A |
| 10 | The verified Ohm's Law graph is navigable by keyboard, with O and V | A |
| 11 | Unverified ammeter label and edges produce the warning and are never stated as fact | A |
| 12 | SAHA Voice runs real local inference (`origin=local-model`) with ≥ 1 validated citation | H |
| 13 | Every answer sentence's citation points at real lesson text | A |
| 14 | Off-topic or unverified questions abstain | A (+ H on the real model) |
| 15 | Teacher microphone capture works in a browser | H |
| 16 | Whisper transcribes the synthetic WAV and live speech locally | H |
| 17 | Students receive completed captions; transcript saved and indexed | A (H with Whisper) |
| 18 | Generated questions validated and served only after approval; sync re-marks them | A |
| 19 | Offline quiz works; attempts queue and sync idempotently | A (e2e) |
| 20 | Teacher routes: 404 on port 8000; auth and CSRF on port 8001 | A |
| 21 | Uploads validated and stored with generated names; no path traversal | A |
| 22 | Ollama, Whisper or Tesseract down → degraded state, app keeps working | A |
| 23 | Backup → restore round trip verified | A + H |
| 24 | Docker/Podman and systemd deployment starts on Fedora; readiness is green | H |
| 25 | Offline modes A, B and C tested on the production build | A (e2e) + H (real airplane mode) |
| 26 | Keyboard journeys and axe are clean; screen-reader testing with real users still pending | A + U |
| 27 | `SAHA_ENV=production` refuses demo providers unless explicitly allowed, and labels them | A |

---

## 15. Final report (print it and save it as `docs/COMPLETION_REPORT.md`)

1. **Branches and commits:** the base, the working branch, the commit list, the WIP snapshot. Confirm nothing was
   pushed.
2. **Database repair:** the root cause; the backups made (paths); `user_version` before and after; row counts
   before and after.
3. **Measured environment:** CPU, RAM, GPU, disk; binaries and models present.
4. **Test counts before and after:** pytest, Vitest web, Vitest teacher, e2e; axe results.
5. **Feature matrix:** using the §3 statuses, with evidence. User-facing capability and AI implementation on
   separate rows.
6. **Real-model and hardware evidence:** the exact commands and outputs for Ollama, Whisper (file and
   microphone), Tesseract and the deployment. Otherwise "not run" plus the reason.
7. **Benchmarks:** links to the files, or "none collected". Never estimated.
8. **Deck and report claims still unsupported:** the slide or section, and the claim.
9. **Every new dependency,** with its reason.
10. **Remaining risks and team decisions.**

Be literal. If you did not run it, say so.
