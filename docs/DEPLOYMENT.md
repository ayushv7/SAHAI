# SAHA School Server Deployment & Operations Guide

SAHA is designed to run on a single Linux school machine serving students on port `8000` and teachers on port `8001` over the school LAN without requiring cloud internet access.

---

## 1. Prerequisites & Pre-installed Offline Weights

1. **System packages** (Fedora / Debian / Ubuntu):
   - Python `3.12+` (verified on Python `3.14.10`) + [`uv`](https://docs.astral.sh/uv/)
   - Node.js `22+` (for building `@saha/web` and `@saha/teacher`)
   - Tesseract OCR + language packs (`eng`, optional `hin`)
   - `ollama` (listening strictly on `127.0.0.1:11434`)
2. **Offline AI weights (install once while connected to setup network)**:
   - Pull your chosen Ollama instruction model (`ollama pull qwen3.5:4b-q4_K_M`; smoke-tested 2026-12-12).
   - Cache `faster-whisper-small` (`WHISPER_LOCAL_FILES_ONLY=true`) under `~/.cache/huggingface/hub` or `WHISPER_MODEL_PATH`.

---

## 2. Production Mode Configuration (`APP_ENV=production`)

Copy `apps/server/.env.production.example` to `apps/server/.env`:

```sh
cp apps/server/.env.production.example apps/server/.env
```

In `APP_ENV=production`, SAHA enforces startup guards and refuses to boot if any simulated provider is configured (`SPEECH=scripted`, `TUTOR=cached`, `DIAGRAM=preverified`, `OCR_ENABLED=false`, or wildcard `CORS_ORIGINS=*`). Automatic fallback to fixture tutor answers or preverified fixture diagrams is disabled.

Set critical deployment values before launch:

- `LAN_HOST=<school-server-lan-ip-or-hostname>`
- `SECURE_COOKIE=true` (when served behind HTTPS Caddy/Nginx)
- `WEB_DIST=/opt/saha/apps/web/dist`
- `TEACHER_WEB_DIST=/opt/saha/apps/teacher/dist`

---

## 3. Build Frontend & Backend

```sh
npm ci
npm run build
cd apps/server && uv sync --frozen --no-dev
```

---

## 4. Deployment Options

### Option A: systemd + HTTPS Reverse Proxy (Recommended on Linux PC)

1. Install unit files from [`deploy/`](../deploy):
   - `deploy/saha-student.service`
   - `deploy/saha-teacher.service`
   - `deploy/saha-backup.service` + `deploy/saha-backup.timer`
2. Place a TLS reverse proxy ([`deploy/Caddyfile.example`](../deploy/Caddyfile.example)) in front of `:8000` and `:8001` so browser microphone capture (`navigator.mediaDevices.getUserMedia`) works cleanly on teacher devices over the LAN.
3. Enable services:
   ```sh
   sudo systemctl daemon-reload
   sudo systemctl enable --now saha-student saha-teacher saha-backup.timer
   ```

### Option B: Docker Compose

```sh
APP_ENV=production SPEECH=whisper TUTOR=ollama DIAGRAM=ocr \
  LAN_HOST=192.168.1.20 docker compose up --build -d
```

Both `student` (`:8000`) and `teacher` (`:8001`) share the `saha-data` persistent SQLite WAL volume.

---

## 5. Firewall & Network Isolation Rules

| Port              | Service         | Network Exposure                                             |
| ----------------- | --------------- | ------------------------------------------------------------ |
| `443` (or `8000`) | Student server  | School LAN (students + teachers)                             |
| `8443` / `8001`   | Teacher console | Restrict via firewall to teacher devices / school staff VLAN |
| `11434`           | Ollama daemon   | **`127.0.0.1` localhost ONLY — NEVER expose on LAN**         |

---

## 6. Health Checks, Backups, Restore & Rollback

### Liveness & Readiness Probes

- Student liveness: `GET /api/health`
- Student readiness: `GET /api/ready` (`503` if database fails; `200 status=degraded` if optional Ollama model is temporarily unavailable while core reading/offline quizzes still operate)
- Teacher liveness/readiness: `GET /api/teacher/health` and `GET /api/teacher/ready`
- Every response includes `X-Request-ID` for correlation in structured logs.

### Online Verified SQLite Backup, Restore & Retention

```sh
cd apps/server

# Create an online consistent backup (runs PRAGMA integrity_check)
uv run saha-teacher backup

# Restore cleanly from a verified archive (automatically saves a safety backup first)
uv run saha-teacher restore data/backups/saha_20261211T000000Z.sqlite3

# Purge expired login tokens, stale sessions, and retained audio clips older than 7 days
uv run saha-teacher prune --days 7
```

### Update & Rollback Procedure

1. Run `saha-teacher backup` before updating code.
2. Pull new code, run `npm run build` and `cd apps/server && uv sync --frozen --no-dev`, then restart `saha-student` and `saha-teacher`.
3. If an update fails, check out the previous release tag, run `saha-teacher restore <pre-update-backup>`, and restart services.

---

## 7. Honest Operating Scope

| Operating State            | Available Capabilities                                                                                                                | Limitations                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **LAN only (no internet)** | Uploaded ULR/OCR PDFs & images, live Whisper captions, local Ollama tutor, diagram review, quiz generation & attempt sync             | Optional cloud Gemini diagram vision unavailable                        |
| **Offline (device only)**  | Previously opened chapters cached in IndexedDB, verified diagrams (`cached-verified`), pre-cached lessons, offline MCQs & queued sync | Cannot run server Whisper, server Ollama, or OCR on uncached files      |
| **Internet + LAN**         | All capabilities including optional configured Gemini Vision diagram extraction                                                       | External providers never run unless explicitly configured on the server |

## Checks and operations (added 2026-12-12)

- Liveness `GET /api/health/live`, readiness `GET /api/health/ready` on both servers (503 when the database is
  unreachable, the schema drifted or the files directory is not writable). Compose health checks use readiness.
- `saha-teacher check-db` compares the database with a fresh install and exits 1 on drift. Run it after every update.
- Docker image installs Tesseract (`--build-arg OCR_LANGS="eng hin"` for Hindi) and keeps Whisper models in the
  `saha-models` volume (`HF_HOME=/models`). Containers reach host Ollama through `host.docker.internal`.
- Podman: `podman compose up --build`; on SELinux add `:Z` to the volume mounts.
- Update: back up (`saha-teacher backup`) → pull a tag → start (migrations run forward only) → `check-db` →
  readiness green. Rollback = restore the backup (`saha-teacher restore <file>`) and the previous tag.
- Firewall: port 8000 open to the student LAN; port 8001 only for staff devices or localhost. Behind TLS
  (`deploy/Caddyfile.example`) set `SECURE_COOKIE=true`.
