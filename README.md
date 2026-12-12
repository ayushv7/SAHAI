# SAHA

Offline-first, accessible learning for Indian schools, by Team Orbis.

A teacher speaks and captions appear on students' own devices over the school network. The
transcript is saved into the chapter, next to a tutor that cites the textbook, a quiz that works
without internet, and DiagramVoice for exploring diagrams by keyboard and sound.

This is a demo build. Some capabilities are **simulated**. They are labelled in the app (the orange
**Demo mode** badge, plus "Simulated" and "Cached · offline" tags) and in the table below.

## The MVP journey

| Step                                                                      | In this build                                                                                                                          |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Teacher uploads a chapter (PDF + notes)                                | Real: PyMuPDF ULR extraction + local Tesseract OCR on scanned pages, chunking, SQLite (see [docs/ULR_AND_OCR.md](docs/ULR_AND_OCR.md)) |
| 2. Teacher starts a session; live captions on a second device             | Real delivery over a LAN WebSocket, QR join and device list; **simulated speech** (script)                                             |
| 3. Transcript and files appear in the student's chapter view              | Real                                                                                                                                   |
| 4. Screen reader + TTS setup, and caption/transcript setup                | Real: Listen and Captions views, browser text to speech, persistent settings                                                           |
| 5. Tutor answers grounded in the chapter, with sources                    | Real BM25 retrieval and exact citations; **simulated answers** (12 pre-written)                                                        |
| 6. Quiz, then disconnect: lesson and quiz still work                      | Real: service worker + IndexedDB, answers queue and sync when the server is back                                                       |
| 7. DiagramVoice: circuit by keyboard, spoken warning for unverified label | Real navigation, speech and spatial audio; **simulated extraction** (pre-verified graph)                                               |

### Student-first pathways

SAHA opens as a student app with two ways in: **Classroom** (live, during class) and
**Self-Learning** (chapters, after class). At first visit it asks "How do you learn best?" and
offers five pathways, each named by need with the disability underneath. They can be combined,
skipped, and changed any time in **Profile**, and they are never a diagnosis. **ALO** (`src/lib/alo`) is a
set of pure, deterministic rules: it turns pathways, quiz mastery, connectivity and device into
supports, and "Why this is on" shows its reasons. A manual switch always wins.

| Pathway                        | Classroom                                                       | Self-Learning                                                    | Status                                                                                                     |
| ------------------------------ | --------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Non-visual (blind)             | Finished lines to the screen reader, shared files, DiagramVoice | Listen view, DiagramVoice, audio quiz (keys 1–4), voice question | Real. Voice question uses the browser's **online** speech service ("Cloud · online"); typing works offline |
| Low vision                     | Large high-contrast captions with zoom                          | VisionAdapt magnifier, diagram zoom with overview                | Real                                                                                                       |
| Deaf & hard of hearing         | Captions as main view, "Question asked" alert, ISL slot         | Transcripts first, text tutor, ISL slot                          | Real, except the **ISL slot is empty**: pre-recorded clips only, none recorded yet                         |
| Reading (dyslexia)             | Short chunked lines, key terms highlighted                      | ConceptFlow read-along, "Simpler" answers first                  | Real                                                                                                       |
| Focus & sensory (ADHD, autism) | One line at a time, "Now" marker, no motion                     | Step-by-step sections, checkpoints, 3-question short quiz        | Real                                                                                                       |

The tutor answers only when retrieval backs it. If the passages cover less than 60% of the
question's key terms, it says "I can't verify that from this chapter" and shows the nearest
sources.

All seven steps run end to end in `e2e/mvp.spec.ts`, and a pathway journey (pick a pathway, join
the class, open the chapter, ask the tutor, take the quiz offline) in `e2e/pathway.spec.ts`. Both
run an axe accessibility check at each step.

## Providers and roadmap

Each hard capability sits behind an interface. The provider is chosen in `apps/server/.env`.

| Capability      | Default (simulated / fixture)                         | Real implementations (configured in `apps/server/.env`)                                                                                                                       |
| --------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Speech to text  | `SPEECH=scripted`: `ScriptedLecture`                  | `SPEECH=whisper`: `WhisperSpeechProvider` ("Local Whisper", `faster-whisper` + Silero VAD; see [docs/LOCAL_SPEECH_SETUP.md](docs/LOCAL_SPEECH_SETUP.md))                      |
| Lesson tutor    | `TUTOR=cached`: `CachedAnswers` + real BM25 retrieval | `TUTOR=ollama`: `OllamaTutor` ("Local model", grounded generation + SQLite citations + abstention; see [docs/LOCAL_AI_SETUP.md](docs/LOCAL_AI_SETUP.md))                      |
| Diagram reading | `DIAGRAM=preverified`: `PreVerifiedGraph`             | `DIAGRAM=ocr` (local Tesseract OCR check) & optional `DIAGRAM=gemini` (`GEMINI_API_KEY`); `< 0.80` confidence or mismatches queue for teacher review of both labels and edges |
| ULR & OCR       | Same pipeline on all uploads                          | PyMuPDF extraction + local Tesseract OCR (`eng`/`hin`/`eng+hin`) on scanned pages only + SQLite cache (see [docs/ULR_AND_OCR.md](docs/ULR_AND_OCR.md))                        |
| Storage         | SQLite WAL + IndexedDB + Workbox PWA (real)           | Multi-school sync planned                                                                                                                                                     |

Honesty rules (SPEC.md): offline AI is cached or local only; trusted ISL means pre-recorded clips; the
**experimental sign view** is machine-generated, labelled "may be inaccurate", never called an interpreter,
and unvalidated by Deaf signers; Braille needs compatible hardware. There are no testimonials, logos or
user numbers. Implementation status, with evidence for each feature: [docs/STATUS.md](docs/STATUS.md).

## Two servers

SAHA runs as two servers on the school computer, sharing one SQLite database (WAL mode):

| Server  | Address (example)          | Who uses it                   | What it can do                                                                                                              |
| ------- | -------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Student | `http://192.168.1.20:8000` | Students, on the school Wi-Fi | The student app; read chapters, join classes, send quiz answers. Nothing else.                                              |
| Teacher | `http://192.168.1.20:8001` | Teachers                      | The teacher console: upload, start and end classes, share files, correct transcripts, verify diagram labels, class insights |

Teacher routes do not exist on the student server (tests check this). The teacher console asks for
a **PIN on first run** (6 to 12 digits, stored as an argon2 hash). Logins use an httpOnly,
SameSite=Strict cookie that lasts 8 hours, writes need a CSRF token, and failed logins back off.
Set `SECURE_COOKIE=true` if the teacher server sits behind HTTPS. You can also keep port 8001
off the student Wi-Fi with your firewall.

**Forgot the PIN?** On the school computer, run `npm run teacher:reset-pin` (or
`docker compose run --rm teacher saha-teacher reset-pin`). This clears the PIN and logs everyone
out; the next visit to the console asks for a new one.

## Run it

Requirements: Node 22, [uv](https://docs.astral.sh/uv/), Python 3.12+.

```sh
npm install
cd apps/server && uv sync && cp .env.example .env && cd ../..
npm run dev
```

This starts the student app on http://localhost:5173, the teacher console on
http://localhost:5174, and both servers. QR codes in development point to the student app on
port 5173. The service worker (offline reloads) only runs in a production build.

These prerequisites are enough to run the default demo. **Ollama and a Whisper model are not
required to start SAHA**: the defaults use scripted captions and cached tutor answers. Install
additional local tools only when enabling the corresponding capability:

| Capability | Additional requirement | Configuration and setup |
| --- | --- | --- |
| Local live captions | Download the Whisper model once on the server; after that, it can run offline. | Set `SPEECH=whisper` in `apps/server/.env`; see [Local Whisper setup](docs/LOCAL_SPEECH_SETUP.md). |
| Local AI tutor | Install and run Ollama, then pull the configured model. | Set `TUTOR=ollama` in `apps/server/.env`; see [Local AI setup](docs/LOCAL_AI_SETUP.md). |
| OCR for scanned PDFs and diagram checks | Install Tesseract and the language data you need. Selectable PDF text does not need OCR. | See [ULR and OCR](docs/ULR_AND_OCR.md) and [Local AI setup](docs/LOCAL_AI_SETUP.md). |

The starter values for these options are documented in [`apps/server/.env.example`](apps/server/.env.example).
After changing them, restart the server processes.

### School-server mode

For this mode, install Docker with the Compose plugin and replace the example address below with
the school computer's LAN address:

```sh
LAN_HOST=192.168.1.20 docker compose up --build   # this machine's LAN address
```

There are two services built from one image. The student service is on port 8000 and the teacher
service on port 8001; data lives in the `saha-data` volume. `LAN_HOST` is needed because a
container cannot see the host's network address, and join links and QR codes use it.

### Look and feel

Both apps have a **Theme** setting (System / Light / Dark) and a **Motion** setting (Full /
Reduced / Off; Off is automatic with reduced-motion devices and the Focus & sensory pathway). On
a computer with a mouse, cards tilt slightly toward the cursor and main buttons lean toward it;
this is off with touch and whenever motion is not Full. See [DESIGN.md](DESIGN.md).

## Demo script

1. In the **teacher console** (port 8001; 5174 in dev), set a PIN, then **Upload**: subject
   "Science", title "Electric circuits", drop `fixtures/chapter/electric-circuits.pdf` and add
   the notes `fixtures/chapter/electric-circuits-notes.md`. The preview shows what was read.
2. **Start a class with this chapter**. Scan the QR code with a phone on the same Wi-Fi, or
   enter the class code under **Classroom** in the student app. The phone appears under
   **Connected devices**, and the caption monitor shows each line. Captions appear word by word, and the phone shows up
   under **Connected devices**. Finished lines are announced to screen readers.
3. Let the lecture finish or press **End class**. Fix any line in **Transcripts**, and confirm
   R2's label in **Diagram review**. Open the chapter as a student: the transcript
   is listed under "Class transcripts" with timestamps.
4. On the chapter, switch **Lesson view** between _Listen_ (chapter text first; turn on read aloud
   and use Play/Next) and _Captions and transcripts_ (transcripts first, large, searchable).
   **Settings** in the header sets text size, contrast, spacing, caption size, voice and speed.
5. In **Ask about this chapter**, ask "Explain Ohm's law". You'll see "Searched N passages → 3 used"
   with relevance bars, then the answer typed out with a **Cached · offline** badge (press **Stop**
   to halt it). Click a **p. 2** chip: the chapter opens beside the tutor, scrolled to the exact
   sentence, highlighted (Escape returns). Switch **Answer style** to Simpler, Example or Step by
   step. With read aloud on, **Read aloud** highlights each word as it is spoken (where the voice
   reports word positions). Ask something off-topic and the tutor says the chapter does not
   cover it instead of guessing.

6. Open **Take the quiz** and answer a few questions (each answer cites the exact sentence). Now
   cut the network: either pull the plug / airplane mode, or use the **demo network switch** in
   the header (Online / School LAN only / Offline). Reload the chapter and the quiz: both load
   from this device. Answer more questions and watch "**2 answers waiting to sync**". Switch back
   online and the counter drains one by one as each answer reaches the school server. The
   chapter's **Your progress** shows topic rings and **Revise next**.

7. Under **Diagrams**, choose **Explore**. Tab to the circuit and use the arrow keys: each part is
   spoken (turn on **Speak**) and, with **Sound** on, a short tone plays from the left or right
   matching its position, higher for parts near the top. A ring travels along the wire you
   follow. Go Up, Right, Right to reach R2: its label was never checked, so DiagramVoice warns
   you first. Enter gives details with a page citation, and **High-contrast diagram** switches
   to heavy black-on-white lines. The **Parts list** is a text version of the whole diagram.

### The demo network switch

It simulates network conditions _inside SAHA_ (labelled "Demo network switch"): Offline stops
all server calls, School LAN only marks internet features unavailable. Real conditions are
detected too and the app uses whichever is worse, so a real airplane-mode test behaves the same.
Offline reloads need the production build (`npm run build`, or `docker compose up`), because the
service worker is not active in the Vite dev server.

### How the simulated tutor stays honest

Answers in `fixtures/tutor/` are pre-written for the sample PDF and only load for a chapter whose
PDF has the same SHA-256. Each answer is shown only when the question closely matches (Dice
overlap of key terms ≥ 0.5). Its sources come from a real BM25 search of the chapter text. Any
other question gets "not covered" plus related passages. The tutor never generates text.

- **Typed out, not generated.** Cached answers are revealed word by word for readability. Every
  answer carries a **Cached · offline** badge saying it is pre-written. Typing is off under
  reduced motion and can be switched off in Settings.
- **Retrieval gates the answer.** A cached answer is shown only if the BM25 search for _this_
  question finds a passage on the answer's own pages. "N used" counts those passages.
- **Exact citations.** Each sentence is matched to the passage sentence it restates. A sentence
  with no clear match gets no chip rather than a weak one.
- **Answer styles stay grounded.** Simpler, Example and Step by step are written from the cited
  pages only. `tests/test_fixtures.py` checks each one's key terms against the page text, and a
  style the chapter cannot support (for example, an Example for "What is potential difference?")
  is simply not offered.
- **Badges for other sources** ("Local model", "Cloud · online") exist in code but are never shown
  until those providers are built.

## Checks

- `npm run ci`: ESLint, Prettier, TypeScript, Vitest (unit, component and axe), Ruff, pytest and
  the production build.
- `npm run e2e`: builds both apps, starts both servers on a fresh database and runs MVP steps 1–7,
  the pathway journey, the P7a checks and the teacher-console journey in Chrome with axe (colour
  contrast included). CI runs both.

Design: [DESIGN.md](DESIGN.md). Conventions for contributors and coding agents: [CLAUDE.md](CLAUDE.md).
