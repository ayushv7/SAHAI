# SAHA conventions

SPEC.md is the source of truth. Product facts come from /docs/*.pdf only; never invent them.

## Layout

- `apps/web`: student PWA (React + Vite + TS strict). Pages in `src/routes`, UI in `src/components`, pure logic in `src/lib`, zustand stores in `src/stores`. `apps/teacher`: teacher console, same stack.
- `packages/ui`: design tokens/CSS, motion, theme, pointer effects, captions state, toasts, shared by both apps.
- `apps/server`: FastAPI + SQLite (uv). Two apps (SPEC "Servers"): `create_student_app` (:8000) and `create_teacher_app` (:8001, PIN login). Routes in `routes/{read,student,teacher}.py`, SQL only in `repository.py`, providers in `providers/`. Teacher routes must never be mounted on the student app.
- `packages/shared`: wire types. `apps/server/src/saha_server/schemas.py` mirrors them; change both together.
- `fixtures/`: the only demo content (1 chapter, 1 lecture, …). Keep it small. After changing the PDF, notes or chunker, run `apps/server/scripts/export_fixture_chunks.py`.

## Rules

- Hard capabilities go behind a provider interface (speech, tutor, diagram, storage), chosen via `.env`. Simulated providers set `simulated = True`, so the Demo mode badge shows.
- Honesty: label anything simulated in the UI and README. No fake testimonials, logos or user numbers. Labels: "Local model", "Cached · offline", "Cloud · online", "Demo", "Local Whisper", "Scripted lecture (demo)", "Browser speech · online". The sign view is always "Experimental sign view (machine-generated) — may be inaccurate." Cloud is never a silent fallback.
- Migrations in `db.py` are append-only (`ALL_MIGRATIONS`); never edit a shipped one. `saha-teacher check-db` must stay clean. `APP_ENV=production` refuses simulated providers unless `ALLOW_DEMO_PROVIDERS=true`.
- Student-owned content (`chapters.owner_hash`) is guarded by `routes/deps.guard_owned_content` on every router; keep it on new routes with a `chapter_id` or `file_id`.
- Status with evidence per feature: `docs/STATUS.md`. Update it with every change.
- No `any`, no dead code, no `assert` in server code. Validate on both client and server.
- Every screen has loading, empty and error states. Every page renders `<PageHeader>` (h1 + document title).
- Accessibility: WCAG 2.2 AA. Use semantic HTML first, visible focus, 44px targets (inline chips ≥ 24px, WCAG 2.5.8), `aria-live` via `useAnnouncer`. Partial captions are never announced.
- Styling: follow DESIGN.md (subtle paper); use tokens from `styles/tokens.css` only, never hard-code colours. Teal is primary, orange is for limits and warnings. No gradients, glass, sparkles or icon-card grids.
- Copy: plain and specific, sentence case, left-aligned.
- Prefer mature libraries (pdfjs-dist, idb, workbox, minisearch, zustand, react-router) over hand-rolled code.

## Commands (from repo root)

- `npm run dev`: student app :5173 and teacher console :5174, plus both servers (:8000, :8001).
- `npm run ci`: lint, typecheck, Vitest, ruff, pytest, build. Run it before every commit.
- `npm run e2e`: build, then Playwright MVP steps 1–7 with axe (uses installed Chrome locally).
- `npm run format`: Prettier + ruff format.
- `docker compose up`: school-server mode, student :8000 and teacher :8001. `npm run teacher:reset-pin` clears the PIN.
