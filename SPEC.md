# SAHA — Specification and Architecture (Source of Truth)

## Product

Offline-first, AI-assisted, preference-adaptive accessible learning platform for Indian schools. Team Orbis (Ayush, Joel Abraham, Neyaash, Srishanth) — Code Rush 2.0. Tagline: "One lesson. Different ways to learn."

- Classroom Connect: teacher speaks → captions on student devices over the school LAN → transcript saved to the chapter.
- Accessible Self-Learning: the same chapter, structured via Universal Lesson Representation (ULR), adapted by learner preferences and ALO into reading, audio, visual adaptation, DiagramVoice, SAHA Voice, and Smart Practice.

## Information architecture (student-first)

- Default role = Student. Two top-level sections: Classroom (live, during class) and Self-Learning (chapters, after class).
- Five pathways, labelled by need with the disability named underneath:
  - Non-visual (blind)
  - Low vision
  - Deaf & hard of hearing
  - Reading (dyslexia)
  - Focus & sensory (ADHD, autism)
- Chosen at first visit via non-blocking onboarding or the Profile sheet (combinable, changeable anytime, never a diagnosis); stored in `saha.profile`. Opening `/classroom/:sessionId` directly via QR or code never blocks captions with an onboarding modal.
- A pathway is a mode applied to BOTH sections, plus a hub page per pathway (`/pathways/:id`) listing its tools in Classroom and Self-Learning.
- ALO (pure deterministic rules) turns pathways + mastery + connectivity + device capabilities into enabled supports, with reasons shown in "Why this is on". Manual overrides always win.
- Teacher console runs separately on port `:8001` behind teacher PIN authentication: upload chapters, run classes (QR + live speech/captions + shared files), correct transcripts, verify diagram labels and connections, and review aggregated class insights.

## Architecture (providers behind interfaces)

- Monorepo: `/apps/web` (React + Vite + TypeScript strict, PWA), `/apps/teacher` (React + Vite + TypeScript strict), `/apps/server` (Python 3.14 FastAPI + SQLite WAL), `/packages/shared` (wire contracts), `/packages/ui` (design tokens & shared UI).
- Hard capabilities sit behind provider interfaces configured via `.env`:
  - `SpeechProvider`: `ScriptedLecture` (`SPEECH=scripted`, simulated) | `WhisperSpeechProvider` (`SPEECH=whisper`, real local `faster-whisper` `small` CPU `int8` + Silero VAD).
  - `TutorProvider`: `CachedAnswers` (`TUTOR=cached`, simulated fallback) | `OllamaTutor` (`TUTOR=ollama`, real local Ollama `/api/chat` with SQLite passage & citation validation and safe abstention). Browser MiniSearch BM25 retrieval runs offline in the client.
  - `DiagramExtractor`: `PreVerifiedGraph` (`DIAGRAM=preverified`, simulated) | `OcrDiagramExtractor` (`DIAGRAM=ocr`, local Tesseract label cross-check) | `GeminiVisionDiagramExtractor` (`DIAGRAM=gemini`, optional online vision + OCR cross-check).
  - ULR & OCR pipeline: PyMuPDF text/table/structure extraction + local Tesseract OCR on scanned pages only + SQLite `page_ocr_cache`, preserving exact original PDFs.
  - Storage: SQLite (WAL mode) on the server; IndexedDB + Workbox Service Worker + idempotent attempt sync queue on student devices.
- LAN vs Offline vs Cloud states: (A) Internet off / LAN on keeps school server, Whisper captions, Ollama tutor, ULR/OCR, and diagram verification working; (B) Internet & LAN off uses device-cached chapters, verified graphs, cached tutor answers, and offline MCQ queues; (C) Full connectivity enables optional configured cloud features.

## Honesty rules

- Simulated is fine; misrepresented is not. Label simulated providers (`simulated=True`), local models (`simulated=False`), cached fallback, and online cloud models explicitly in UI and docs.
- Generated ULR outlines, caption-inferred diagram relationships, and generated MCQs must be marked as derived/generated; uncertain OCR or `< 0.80` diagram confidences are flagged for review.
- Offline AI = cached or school-server local model only; trusted ISL = verified pre-recorded clips; the experimental machine sign view is always labelled "Experimental sign view (machine-generated) — may be inaccurate" and never called an interpreter or translation; Braille = compatible external hardware only. No testimonials, fake school logos, or user counts.

## Design & Accessibility (WCAG 2.2 AA)

- Light & dark paper themes: paper `#F8F6F1`, sheet `#FFFEFB`, ink `#1C1F24`, slate `#55595F`, teal `#0A7F6F` (primary), burnt orange `#C2410C` (warnings/limits).
- Fonts: Source Serif 4 for headlines; Atkinson Hyperlegible for body.
- Banned: purple/blue gradients, glassmorphism, sparkle icons, generic AI cards.
- Accessibility: WCAG 2.2 AA target, skip links, visible focus rings, keyboard-only operation (`DiagramVoice`, quiz shortcuts, sheet trapping), semantic HTML, ARIA live regions (only final captions announced), adjustable text/spacing/contrast/reading width, and an Accessibility & Privacy page (`/accessibility`).

## Motion

- Library: `motion` (motion.dev) for React + the View Transitions API for page changes.
- Tokens: durations 120 / 200 / 320 / 480 ms; ease-out for enter, ease-in for exit; one spring (stiffness 380, damping 30).
- Global setting Motion: Full / Reduced / Off. Off when `prefers-reduced-motion` or the Focus & sensory pathway is on (the student can override).
- Reduced = fades only; Off = instant. No flashing, no shimmer, no confetti, nothing looping faster than 2 s.

## Servers

- Student server (`:8000`, open on the LAN): student app + read/join/quiz-attempt/tutor APIs, plus a student's own documents and recordings (private to the device's anonymous cookie). Teacher routes do not exist on `:8000`.
- Teacher server (`:8001`): separate teacher console app + write APIs (upload, sessions, transcript correction, diagram verification, class insights). PIN login set on first run (minimum 6 digits, argon2 hash, httpOnly SameSite=Strict cookie, CSRF token, rate-limited login, 8-hour expiry).
- Both share one SQLite database in WAL mode via a shared volume; teacher endpoints never run on `:8000`.

## Quality bar

- ESLint + Prettier + TypeScript strict (`no any`); Ruff + pytest on the server (`no assert` in server app code; SQL exclusively inside `repository.py`; append-only migrations).
- Tests across Vitest + axe, pytest (including mocked local AI/Whisper/OCR/security isolation tests), and Playwright E2E journeys.

## Team update, 12 Dec 2026 (Spec2 §0)

- Pointer narration: speaks role, name and state under the pointer (ALO `pointer-narration`, on for Non-visual; Alt+Shift+P; never in `aria-live`).
- My documents: students upload PDFs, photos, DOCX or TXT; OCR with installed Tesseract packs; non-English text is machine-translated to English by the local model with the original one click away; private to the uploading device; retention and teacher bulk delete.
- Record → notes: teacher class notes and private student recordings, transcribed by local Whisper (audio not kept); notes cite transcript lines and ungrounded points are dropped; labelled "AI notes from the recording — check against the transcript".
- Experimental sign view: finished caption lines only, gloss by the local model (or English word order), teacher-verified lexicon clips, fingerspelling otherwise; ISL by default, ASL selectable; off until the learner turns it on.
- Local AI by default (Ollama `qwen3.5:4b-q4_K_M`, `think: false`, one priority gate per server); cloud models are opt-in only and never a silent fallback.
