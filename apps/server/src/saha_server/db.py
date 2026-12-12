"""SQLite access. Each call opens a short-lived connection; SQLite handles this cheaply."""

import re
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from functools import cache
from pathlib import Path

_SHORT_QUOTED_RE = re.compile(r'\(\s*label\s*:\s*"([^"]+)"\s*\)', re.IGNORECASE)

SCHEMA = """
CREATE TABLE IF NOT EXISTS chapters (
    id INTEGER PRIMARY KEY,
    subject TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY,
    chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('pdf', 'notes')),
    filename TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    media_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY,
    chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('live', 'ended')),
    started_at TEXT NOT NULL,
    ended_at TEXT
);
CREATE TABLE IF NOT EXISTS chunks (
    id INTEGER PRIMARY KEY,
    chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('pdf', 'notes', 'transcript')),
    page INTEGER,
    session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transcript_lines (
    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    text TEXT NOT NULL,
    offset_ms INTEGER NOT NULL,
    PRIMARY KEY (session_id, seq)
);
CREATE INDEX IF NOT EXISTS chunks_chapter ON chunks(chapter_id, position);
CREATE INDEX IF NOT EXISTS sessions_chapter ON sessions(chapter_id);
"""


# Each migration upgrades PRAGMA user_version by one. Never edit one that has shipped.
MIGRATIONS: list[str] = [
    SCHEMA,
    # v2: fingerprint of the uploaded PDF, used to find pre-written tutor answers.
    "ALTER TABLE chapters ADD COLUMN pdf_sha256 TEXT",
    # v3: quiz attempts synced from devices; the id is generated on the device.
    """
    CREATE TABLE quiz_attempts (
        id TEXT PRIMARY KEY,
        chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
        question_id TEXT NOT NULL,
        chosen_index INTEGER NOT NULL,
        correct INTEGER NOT NULL,
        answered_at TEXT NOT NULL,
        received_at TEXT NOT NULL
    );
    CREATE INDEX quiz_attempts_chapter ON quiz_attempts(chapter_id);
    """,
    # v4: split student/teacher servers. Devices following a class (written by the student server,
    # read by the teacher console), teacher-verified diagram labels, teacher PIN and logins, and
    # transcript corrections.
    """
    CREATE TABLE session_devices (
        session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        device_id TEXT NOT NULL,
        label TEXT NOT NULL,
        joined_at TEXT NOT NULL,
        PRIMARY KEY (session_id, device_id)
    );
    CREATE TABLE diagram_labels (
        pdf_sha256 TEXT NOT NULL,
        diagram_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        label TEXT NOT NULL,
        label_short TEXT NOT NULL,
        verified_at TEXT NOT NULL,
        PRIMARY KEY (pdf_sha256, diagram_id, node_id)
    );
    CREATE TABLE teacher_pin (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        pin_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    CREATE TABLE teacher_sessions (
        token_hash TEXT PRIMARY KEY,
        csrf_token TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
    );
    ALTER TABLE transcript_lines ADD COLUMN corrected INTEGER NOT NULL DEFAULT 0;
    -- Files gain the 'shared' kind (shared during a live class). SQLite cannot alter a CHECK,
    -- so the table is rebuilt with every row kept.
    CREATE TABLE files_v4 (
        id INTEGER PRIMARY KEY,
        chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('pdf', 'notes', 'shared')),
        filename TEXT NOT NULL,
        stored_name TEXT NOT NULL,
        media_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL
    );
    INSERT INTO files_v4 SELECT id, chapter_id, kind, filename, stored_name, media_type, size_bytes
        FROM files;
    DROP TABLE files;
    ALTER TABLE files_v4 RENAME TO files;
    """,
    # 5: Universal Lesson Representation metadata and page-level OCR cache.
    """
    CREATE TABLE chapter_ulr (
        chapter_id INTEGER PRIMARY KEY REFERENCES chapters(id) ON DELETE CASCADE,
        schema_version TEXT NOT NULL,
        ulr_json TEXT NOT NULL,
        summary_json TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    CREATE TABLE page_ocr_cache (
        cache_key TEXT PRIMARY KEY,
        page_sha256 TEXT NOT NULL,
        ocr_language TEXT NOT NULL,
        dpi INTEGER NOT NULL,
        text TEXT NOT NULL,
        confidence REAL NOT NULL,
        uncertain INTEGER NOT NULL DEFAULT 0,
        uncertainty_reason TEXT,
        blocks_json TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    CREATE INDEX page_ocr_cache_sha_idx ON page_ocr_cache(page_sha256);
    """,
    # 6: Extracted chapter diagrams (OCR/vision) and verified edge overrides.
    """
    CREATE TABLE chapter_diagrams (
        pdf_sha256 TEXT NOT NULL,
        diagram_id TEXT NOT NULL,
        diagram_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (pdf_sha256, diagram_id)
    );
    CREATE TABLE diagram_edges (
        pdf_sha256 TEXT NOT NULL,
        diagram_id TEXT NOT NULL,
        edge_id TEXT NOT NULL,
        connection_type TEXT,
        verified INTEGER NOT NULL DEFAULT 1,
        verified_at TEXT NOT NULL,
        PRIMARY KEY (pdf_sha256, diagram_id, edge_id)
    );
    """,
]


def canonical_short_label(label: str) -> str:
    """Derive a concise diagram canvas short label (<= 40 chars) from an existing label."""
    cleaned = " ".join(label.split()).strip()
    if not cleaned:
        return ""
    if quoted := _SHORT_QUOTED_RE.search(cleaned):
        return quoted.group(1).strip()[:40]
    if cleaned.lower().startswith("junction where"):
        return ""
    if len(cleaned) <= 40:
        return cleaned
    for sep in (",", ";", " — ", " - ", "("):
        if sep in cleaned:
            prefix = cleaned.split(sep, maxsplit=1)[0].strip()
            if prefix and len(prefix) <= 40:
                return prefix
    truncated = cleaned[:39].rsplit(" ", maxsplit=1)[0].strip() or cleaned[:39]
    return f"{truncated}…"


def _repair_v6_schema(conn: sqlite3.Connection) -> None:
    """v7: repair drifted v4/v6 databases missing diagram_labels.label_short or files 'shared'."""
    label_cols = [r[1] for r in conn.execute("PRAGMA table_info(diagram_labels)").fetchall()]
    if "label_short" not in label_cols:
        existing_rows = conn.execute(
            "SELECT pdf_sha256, diagram_id, node_id, label, verified_at FROM diagram_labels"
        ).fetchall()
        conn.execute(
            """
            CREATE TABLE diagram_labels_v7 (
                pdf_sha256 TEXT NOT NULL,
                diagram_id TEXT NOT NULL,
                node_id TEXT NOT NULL,
                label TEXT NOT NULL,
                label_short TEXT NOT NULL,
                verified_at TEXT NOT NULL,
                PRIMARY KEY (pdf_sha256, diagram_id, node_id)
            )
            """
        )
        conn.executemany(
            "INSERT INTO diagram_labels_v7"
            " (pdf_sha256, diagram_id, node_id, label, label_short, verified_at)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            [
                (
                    row[0],
                    row[1],
                    row[2],
                    row[3],
                    canonical_short_label(str(row[3])),
                    row[4],
                )
                for row in existing_rows
            ],
        )
        conn.execute("DROP TABLE diagram_labels")
        conn.execute("ALTER TABLE diagram_labels_v7 RENAME TO diagram_labels")
    else:
        null_rows = conn.execute(
            "SELECT pdf_sha256, diagram_id, node_id, label FROM diagram_labels"
            " WHERE label_short IS NULL"
        ).fetchall()
        if null_rows:
            conn.executemany(
                "UPDATE diagram_labels SET label_short = ?"
                " WHERE pdf_sha256 = ? AND diagram_id = ? AND node_id = ?",
                [(canonical_short_label(str(row[3])), row[0], row[1], row[2]) for row in null_rows],
            )

    files_ddl_row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'files'"
    ).fetchone()
    if files_ddl_row is not None and "'shared'" not in str(files_ddl_row[0]):
        conn.execute(
            """
            CREATE TABLE files_v7 (
                id INTEGER PRIMARY KEY,
                chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
                kind TEXT NOT NULL CHECK (kind IN ('pdf', 'notes', 'shared')),
                filename TEXT NOT NULL,
                stored_name TEXT NOT NULL,
                media_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL
            )
            """
        )
        conn.execute(
            "INSERT INTO files_v7"
            " SELECT id, chapter_id, kind, filename, stored_name, media_type, size_bytes FROM files"
        )
        conn.execute("DROP TABLE files")
        conn.execute("ALTER TABLE files_v7 RENAME TO files")


_V8_PERSISTENCE = """
CREATE TABLE IF NOT EXISTS upload_jobs (
    job_id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    stage TEXT NOT NULL,
    current_page INTEGER NOT NULL DEFAULT 0,
    total_pages INTEGER NOT NULL DEFAULT 0,
    ocr_pages INTEGER NOT NULL DEFAULT 0,
    message TEXT NOT NULL DEFAULT '',
    chapter_id INTEGER REFERENCES chapters(id) ON DELETE SET NULL,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chapter_quizzes (
    chapter_id INTEGER PRIMARY KEY REFERENCES chapters(id) ON DELETE CASCADE,
    questions_json TEXT NOT NULL,
    origin TEXT NOT NULL,
    model_name TEXT,
    verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""

# Student documents (Spec2 §0.2): a chapter row owned by a device (NULL = class chapter), and
# a machine translation kept next to the original text of each chunk.
_V9_STUDENT_DOCUMENTS = """
ALTER TABLE chapters ADD COLUMN owner_hash TEXT;
ALTER TABLE chunks ADD COLUMN original_text TEXT;
ALTER TABLE chunks ADD COLUMN original_lang TEXT;
ALTER TABLE chunks ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS chapters_owner ON chapters(owner_hash);
"""

# Lesson notes from a recording (Spec2 §0.3), and settings a teacher changes at runtime.
_V10_NOTES_AND_SETTINGS = """
CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY,
    owner_kind TEXT NOT NULL CHECK (owner_kind IN ('teacher', 'student')),
    owner_ref TEXT,
    session_id INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
    chapter_id INTEGER REFERENCES chapters(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ready', 'rejected'))
);
CREATE INDEX IF NOT EXISTS notes_chapter ON notes(chapter_id);
CREATE TABLE IF NOT EXISTS server_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""

# Sign lexicon (Spec2 §0.4): short clips a teacher uploads and verifies for one gloss each.
_V11_SIGN_LEXICON = """
CREATE TABLE IF NOT EXISTS sign_lexicon (
    id INTEGER PRIMARY KEY,
    language TEXT NOT NULL CHECK (language IN ('isl', 'asl')),
    gloss TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    media_type TEXT NOT NULL,
    verified_at TEXT NOT NULL,
    UNIQUE (language, gloss)
);
"""

# Who translated a chunk: the local model or the opt-in cloud model (Spec2 §0.6 labels).
_V12_TRANSLATED_BY = """
ALTER TABLE chunks ADD COLUMN translated_by TEXT;
"""

# Real multi-stage diagram pipeline: extracted crops, crop-hash-keyed cache, and persistent jobs.
_V13_DIAGRAM_PIPELINE = """
CREATE TABLE IF NOT EXISTS diagram_crops (
    doc_sha256 TEXT NOT NULL,
    diagram_id TEXT NOT NULL,
    page INTEGER NOT NULL,
    source_type TEXT NOT NULL,
    section_label TEXT,
    bbox_json TEXT,
    detection_method TEXT NOT NULL,
    detection_confidence REAL NOT NULL,
    crop_hash TEXT NOT NULL,
    crop_stored_name TEXT NOT NULL,
    vector_summary_json TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (doc_sha256, diagram_id)
);
CREATE INDEX IF NOT EXISTS diagram_crops_page ON diagram_crops(doc_sha256, page);
CREATE TABLE IF NOT EXISTS diagram_analysis_cache (
    cache_key TEXT PRIMARY KEY,
    doc_sha256 TEXT NOT NULL,
    page INTEGER NOT NULL,
    crop_hash TEXT NOT NULL,
    pipeline_version TEXT NOT NULL,
    model_id TEXT NOT NULL,
    status TEXT NOT NULL,
    diagram_json TEXT NOT NULL,
    processing_ms INTEGER,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS diagram_cache_lookup
    ON diagram_analysis_cache(doc_sha256, page, crop_hash, pipeline_version, model_id);
CREATE TABLE IF NOT EXISTS diagram_jobs (
    job_id TEXT PRIMARY KEY,
    chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
    doc_sha256 TEXT NOT NULL,
    diagram_id TEXT NOT NULL,
    page INTEGER NOT NULL,
    crop_hash TEXT,
    status TEXT NOT NULL,
    stage_detail TEXT NOT NULL DEFAULT '',
    error_code TEXT,
    error_message TEXT,
    cached INTEGER NOT NULL DEFAULT 0,
    processing_ms INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS diagram_jobs_chapter ON diagram_jobs(chapter_id, diagram_id);
"""

Migration = str | Callable[[sqlite3.Connection], None]
ALL_MIGRATIONS: list[Migration] = [
    *MIGRATIONS,
    _repair_v6_schema,
    _V8_PERSISTENCE,
    _V9_STUDENT_DOCUMENTS,
    _V10_NOTES_AND_SETTINGS,
    _V11_SIGN_LEXICON,
    _V12_TRANSLATED_BY,
    _V13_DIAGRAM_PIPELINE,
]
CURRENT_SCHEMA_VERSION = len(ALL_MIGRATIONS)


def _statements(script: str) -> list[str]:
    """Splits a migration into single statements, so it can run inside one transaction."""
    statements: list[str] = []
    current = ""
    for line in script.splitlines(keepends=True):
        current += line
        if sqlite3.complete_statement(current):
            statements.append(current.strip())
            current = ""
    # A last statement may lack its semicolon (e.g. migration v2).
    statements.append(current.strip())
    return [s for s in statements if s]


def _apply_migrations(conn: sqlite3.Connection, version: int) -> None:
    for number, migration in enumerate(ALL_MIGRATIONS[version:], start=version + 1):
        if callable(migration):
            migration(conn)
        else:
            for statement in _statements(migration):
                conn.execute(statement)
        conn.execute(f"PRAGMA user_version = {number}")


_QUOTED_RE = re.compile(r"'([^']*)'")
SchemaShape = dict[str, tuple[tuple[tuple[str, str, int, int], ...], frozenset[str]]]


def schema_shape(conn: sqlite3.Connection) -> SchemaShape:
    """Columns plus quoted literals per table. Literals stand in for CHECK lists such as
    files.kind; shortcut: does not compare other CHECK or index text, extend if drift appears."""
    shape: SchemaShape = {}
    tables = conn.execute(
        "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    ).fetchall()
    for name, sql in tables:
        columns = tuple(
            (str(c[1]), str(c[2]).upper(), int(c[3]), int(c[5]))
            for c in conn.execute(f'PRAGMA table_info("{name}")')
        )
        shape[str(name)] = (columns, frozenset(_QUOTED_RE.findall(str(sql or ""))))
    return shape


@cache
def expected_schema_shape() -> SchemaShape:
    """The schema a fresh install reaches."""
    conn = sqlite3.connect(":memory:", isolation_level=None)
    try:
        _apply_migrations(conn, 0)
        return schema_shape(conn)
    finally:
        conn.close()


def schema_drift(conn: sqlite3.Connection) -> list[str]:
    """Human-readable differences between this database and a fresh install."""
    issues: list[str] = []
    (version,) = conn.execute("PRAGMA user_version").fetchone()
    if version != CURRENT_SCHEMA_VERSION:
        issues.append(f"user_version is {version}, expected {CURRENT_SCHEMA_VERSION}")
    actual, expected = schema_shape(conn), expected_schema_shape()
    for table in sorted(expected.keys() - actual.keys()):
        issues.append(f"missing table {table}")
    for table in sorted(actual.keys() - expected.keys()):
        issues.append(f"unexpected table {table}")
    for table in sorted(expected.keys() & actual.keys()):
        (want_cols, want_lits), (have_cols, have_lits) = expected[table], actual[table]
        want_names = {c[0]: c for c in want_cols}
        have_names = {c[0]: c for c in have_cols}
        for column in sorted(want_names.keys() - have_names.keys()):
            issues.append(f"{table}: missing column {column}")
        for column in sorted(have_names.keys() - want_names.keys()):
            issues.append(f"{table}: unexpected column {column}")
        for column in sorted(want_names.keys() & have_names.keys()):
            if want_names[column] != have_names[column]:
                issues.append(f"{table}.{column}: type/notnull/pk differ")
        for literal in sorted(want_lits - have_lits):
            issues.append(f"{table}: constraint lacks '{literal}'")
    return issues


# Two processes share the file; wait for the other's write instead of failing at once.
BUSY_TIMEOUT_S = 5.0


class Database:
    def __init__(self, path: Path) -> None:
        self.path = path

    def initialize(self) -> None:
        """WAL mode and migrations. Safe when the student and teacher servers start together:
        migrations run in one IMMEDIATE transaction, so only one process applies each."""
        self.path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self.path, timeout=BUSY_TIMEOUT_S, isolation_level=None)
        try:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.execute("PRAGMA synchronous = NORMAL")
            conn.execute("PRAGMA foreign_keys = ON")
            conn.execute("BEGIN IMMEDIATE")
            (version,) = conn.execute("PRAGMA user_version").fetchone()
            _apply_migrations(conn, version)
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    def health_check(self) -> tuple[bool, int, str]:
        """Run a lightweight integrity and schema probe without leaking DB paths."""
        if not self.path.is_file():
            return (False, 0, "Database file has not been initialized.")
        try:
            with self.connect() as conn:
                (version,) = conn.execute("PRAGMA user_version").fetchone()
                (integrity,) = conn.execute("PRAGMA quick_check(1)").fetchone()
                drift = schema_drift(conn)
            ok = str(integrity).lower() == "ok" and not drift
            if drift:
                integrity = f"schema drift: {len(drift)} issue(s); run `saha-teacher check-db`"
            return (ok, int(version), str(integrity))
        except sqlite3.Error:
            return (False, 0, "Database check failed.")

    def audit(self) -> list[str]:
        """Schema drift against a fresh install; empty when clean."""
        if not self.path.is_file():
            return ["database file does not exist"]
        with self.connect() as conn:
            return schema_drift(conn)

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.path, timeout=BUSY_TIMEOUT_S)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        try:
            with conn:
                yield conn
        finally:
            conn.close()
