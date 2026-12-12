# Completion report: Spec2 production directive

Date: 2026-12-12. Literal record: what was not run says so.

## 1. Branches and commits

- Base: `feature/local-ai-integration` at `f775aef`. Working branch: `feature/saha-production`.
- Uncommitted work found at start (2,094 lines: production profile, readiness, backups, persistent jobs, limiters,
  deploy units) was committed unchanged as `wip/local-snapshot-20261212-0033` and cherry-picked (`df44d28`).
- 16 commits on top of `f775aef` (`git log --oneline f775aef..feature/saha-production`), one per phase or feature.
- **Nothing was pushed.** No PR, no merge.
- Someone else edited `apps/server/src/saha_server/providers/cloud.py` and `apps/server/tests/test_cloud.py` during
  the work (xAI key prefix check, clearer error reasons). Those edits are left uncommitted for their author.

## 2. Database repair

- Root cause: the database was created by an earlier local v4/v6 variant; the servers had not restarted on code
  containing the v7 repair. When they did, v7 ran.
- `data/saha.sqlite3`: v8 at start, schema audit clean. `data/saha_backup.sqlite3`: v6, missing `label_short` and
  `'shared'`; a copy upgrades to the latest version with every row kept and the audit clean.
- Backups present: `data/saha_backup.sqlite3`, `data/saha_backup_pre_v7.sqlite3`, `data/saha_backup_20261211T174827Z.sqlite3`,
  `data/backups/`. None were modified.
- New migrations, append-only: v9 student documents, v10 notes and settings, v11 sign lexicon, v12 `translated_by`.
  The real database moves to v12 the next time the servers start.

## 3. Measured environment

See `docs/ENVIRONMENT_REPORT.md`: i5-13450HX (16 threads), 23 GiB RAM, RTX 4050 Laptop GPU, 6.6 GB free disk,
Tesseract 5.5.4 (`eng`, `hin`), Ollama 0.40.21 with `qwen3.5:4b-q4_K_M` (vision, tools, thinking), faster-whisper
`small` cached, a PipeWire microphone source.

## 4. Test counts

| Suite                 | Before               | After                                 |
| --------------------- | -------------------- | ------------------------------------- |
| pytest                | 83                   | 111                                   |
| Vitest web            | 181                  | 209                                   |
| Vitest teacher        | 21                   | 21                                    |
| Playwright (with axe) | not run in the audit | 7 passed (adds `e2e/pointer.spec.ts`) |

## 5. Feature matrix

`docs/STATUS.md`, one section per phase, every row with a file and a test or command. User-facing capability and the
AI behind it are separate rows.

## 6. Real-model and hardware evidence

- Ollama/Qwen: JSON answer (4.8 s incl. load), Hindi→English translation with all numbers kept (4.3 s), notes from the
  lecture (11/11 points grounded, 15.1 s), sign gloss (English word order, not sign grammar), SAHA Voice plan for the
  resistor question (`explore_diagram`, 3.8 s), tutor benchmark (p50 2.98 s, p95 4.81 s, 7 answers, 3 abstentions).
- Whisper: synthetic WAV, RTF 0.16, 856 MB; the formula sentence was mis-transcribed.
- Tesseract: the photo-of-a-page OCR test passes on this machine.
- Classroom fan-out: 60 WebSockets, all lines delivered, p95 < 200 ms (loopback).
- **Not run:** real microphone; second-browser end-to-end class; real xAI call (no key); Docker/Podman build;
  systemd start; airplane-mode test on a phone; Piper; touch exploration on a phone.

## 7. Benchmarks

`docs/benchmarks/`: `local-ai-smoke-2026-12-12.md`, `tutor-qwen3.5_4b-q4_K_M-2026-12-11.md`,
`whisper-small-2026-12-12.md`, `classroom-load-*.md`.

## 8. Deck and report claims still unsupported

- Interpreter-quality sign language: not claimed; the machine sign view is experimental and unvalidated.
- Guided/Quick/Custom onboarding (report §5): only the existing pathway dialog.
- Voice-first SAHA Voice in the tutor panel with push-to-talk transcription: API only.
- ConceptFlow vocabulary and summary-first (report §8); diagram evaluation script (report §7): missing.
- Any user validation, including screen-reader users and Deaf signers: pending.

## 9. New dependencies

| Dependency                    | Why                                                                        |
| ----------------------------- | -------------------------------------------------------------------------- |
| `dom-accessibility-api` (web) | Accessible name and role for pointer narration, as the directive requires  |
| `cryptography` (server)       | Fernet encryption of the optional cloud API key, as the directive requires |

DOCX reading uses the standard library (zip + XML), not `python-docx`.

## 10. Remaining risks and team decisions

- Generated quiz questions now need teacher approval; chapters without a verified fixture show "waiting for your
  teacher's check" until a teacher verifies them in the console.
- The local model's sign gloss is English word order; decide whether to keep calling it or use the word-order
  fallback only.
- Gemini default `gemini-3.5-flash-lite`: image input not confirmed on Google's page; verify before `DIAGRAM=gemini`.
- Two servers each have their own LLM queue; Ollama arbitrates between them.
- Student uploads are not encrypted at rest; ownership is a cookie.
- `test_cloud.py` (being edited by someone else) appends lines to a live scripted session; the same race fixed in
  `test_notes.py` (slow the lecture pace) may apply there.
- Disk is 94% full: model or voice downloads and Docker builds need space first.
