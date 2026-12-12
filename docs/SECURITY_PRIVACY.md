# Security and privacy

## What is stored where

| Data                                                  | Where                                                                            | Notes                                                                                                                             |
| ----------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Learner profile (pathways, settings, overrides)       | The student's device (`localStorage` `saha.profile`)                             | Never sent to the server                                                                                                          |
| Saved chapters, quiz attempts waiting to sync         | The device (IndexedDB)                                                           |                                                                                                                                   |
| Quiz attempts                                         | School server (SQLite)                                                           | Aggregate insights only; no per-student ranking                                                                                   |
| Class transcripts and AI notes                        | School server                                                                    | Teachers can correct lines                                                                                                        |
| A student's own documents and recordings' transcripts | School server, owned by a hashed anonymous device cookie                         | Private to that device; deleted after `STUDENT_LESSON_RETENTION_DAYS` (default 90); teachers can bulk-delete but cannot open them |
| Raw classroom audio                                   | Not kept by default (`ALLOW_AUDIO_RETENTION=false`)                              | When enabled: expires after `AUDIO_RETENTION_DAYS`; teachers can delete a session's audio                                         |
| Student recording audio                               | Never stored                                                                     | Transcribed and discarded                                                                                                         |
| Teacher PIN                                           | argon2 hash                                                                      | httpOnly SameSite=Strict cookie, CSRF token, login back-off, 8-hour expiry                                                        |
| Cloud API key (optional, xAI)                         | SQLite, Fernet-encrypted with `SAHA_SECRET_KEY` or `data/secret.key` (mode 0600) | Never returned by the API (only "configured" and the last 4 characters) and never logged                                          |

## External processing

- Everything runs on the school server by default: Ollama, Whisper, Tesseract, browser speech.
- **Gemini** is used only with `DIAGRAM=gemini` and a key, for figures.
- **xAI Grok** is used only for features a teacher turns on after a disclosure, and only for requests that ask for it. Outputs say "Cloud · online (Grok)". Failures are shown, never replaced by the local model.
- Browser speech recognition (when used for voice questions) is an online service and is labelled so.
- Minors: the school is responsible for consent before enabling any cloud feature.

## Logs

JSON lines with a request ID. Paths and status codes only: no questions, document text, audio, PINs, cookies or keys
(`test_errors_carry_code_and_logs_hold_no_learner_content`, `test_key_is_encrypted_never_returned_or_logged_and_features_default_off`).

## Checks in the test suite

- Teacher routes return 404 on the student server (:8000); auth and CSRF on :8001.
- Uploads: extension plus magic bytes for PDF, PNG, JPEG, DOCX, MP4/WebM clips; size limits; password-protected PDFs rejected; stored under generated names.
- Tesseract is invoked only with a regex-validated language list.
- SAHA Voice tools are allowlisted and read-only; unknown tools and extra arguments are rejected.
- Ruff `S` (bandit) rules are on. `npm audit --omit=dev`: 0 vulnerabilities; `uv pip check`: compatible (2026-12-12).

## Known limits

- One school PIN, no named teacher accounts.
- Student ownership is a cookie: clearing site data loses access (documents then expire).
- Uploads are not encrypted at rest; protect the server's disk.
