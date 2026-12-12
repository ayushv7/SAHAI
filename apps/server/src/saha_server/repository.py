"""Reads and writes chapters, files, chunks, sessions and transcripts."""

import json
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from saha_server.chunking import TextChunk, chunk_notes
from saha_server.db import Database
from saha_server.schemas import (
    ChapterDetail,
    ChapterFile,
    ChapterFileKind,
    ChapterSummary,
    Chunk,
    ChunkSource,
    ConnectedDevice,
    Diagram,
    DiagramAnalysisJob,
    DiagramAnalysisStatus,
    DiagramBox,
    LessonNotes,
    QuizAttempt,
    QuizQuestion,
    SavedNotes,
    SessionStatus,
    SessionSummary,
    SignClip,
    Transcript,
    TranscriptLine,
    UlrDocument,
    UlrSummary,
    UploadJobStatus,
)


class SessionAlreadyLiveError(Exception):
    def __init__(self, session_id: int) -> None:
        super().__init__(f"Session {session_id} is already live for this chapter")
        self.session_id = session_id


class SessionNotLiveError(Exception):
    def __init__(self, session_id: int) -> None:
        super().__init__(f"Session {session_id} has already ended")
        self.session_id = session_id


@dataclass(frozen=True)
class NewFile:
    kind: ChapterFileKind
    filename: str
    stored_name: str
    media_type: str
    size_bytes: int


@dataclass(frozen=True)
class StoredFile:
    filename: str
    stored_name: str
    media_type: str


@dataclass(frozen=True)
class CachedPageOcr:
    text: str
    confidence: float
    uncertain: bool
    uncertainty_reason: str | None
    blocks_json: str


@dataclass(frozen=True)
class StoredDiagramCrop:
    doc_sha256: str
    diagram_id: str
    page: int
    source_type: str
    section_label: str | None
    bbox: DiagramBox | None
    detection_method: str
    detection_confidence: float
    crop_hash: str
    crop_stored_name: str
    vector_summary_json: str | None
    created_at: str


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


_SESSION_SELECT = """
SELECT s.id, s.chapter_id, c.title AS chapter_title, c.subject, s.status, s.started_at, s.ended_at
FROM sessions s JOIN chapters c ON c.id = s.chapter_id
"""


def _session(row: sqlite3.Row) -> SessionSummary:
    return SessionSummary(**dict(row))


class Repository:
    def __init__(self, db: Database) -> None:
        self.db = db

    # ---- chapters ----

    def create_chapter(
        self,
        subject: str,
        title: str,
        pdf_sha256: str,
        files: list[NewFile],
        chunks: list[tuple[ChunkSource, TextChunk]],
        ulr: UlrDocument | None = None,
        owner_hash: str | None = None,
    ) -> int:
        with self.db.connect() as conn:
            cursor = conn.execute(
                "INSERT INTO chapters (subject, title, pdf_sha256, created_at, owner_hash)"
                " VALUES (?, ?, ?, ?, ?)",
                (subject, title, pdf_sha256, now_iso(), owner_hash),
            )
            chapter_id = cursor.lastrowid
            if chapter_id is None:
                raise sqlite3.DatabaseError("Chapter insert returned no id")
            conn.executemany(
                "INSERT INTO files"
                " (chapter_id, kind, filename, stored_name, media_type, size_bytes)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                [
                    (chapter_id, f.kind, f.filename, f.stored_name, f.media_type, f.size_bytes)
                    for f in files
                ],
            )
            conn.executemany(
                "INSERT INTO chunks (chapter_id, source, page, position, text)"
                " VALUES (?, ?, ?, ?, ?)",
                [
                    (chapter_id, source, chunk.page, position, chunk.text)
                    for position, (source, chunk) in enumerate(chunks)
                ],
            )
            if ulr is not None:
                stored_ulr = ulr.model_copy(update={"chapter_id": chapter_id})
                summary_json = stored_ulr.summary().model_dump_json()
                conn.execute(
                    "INSERT INTO chapter_ulr"
                    " (chapter_id, schema_version, ulr_json, summary_json, created_at)"
                    " VALUES (?, ?, ?, ?, ?)",
                    (
                        chapter_id,
                        stored_ulr.schema_version,
                        stored_ulr.model_dump_json(),
                        summary_json,
                        now_iso(),
                    ),
                )
        return chapter_id

    def list_chapters(self) -> list[ChapterSummary]:
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT id, subject, title, created_at FROM chapters"
                " WHERE owner_hash IS NULL ORDER BY subject, id"
            ).fetchall()
        return [ChapterSummary(**dict(row)) for row in rows]

    def owned_chapters(self, owner_hash: str) -> list[ChapterSummary]:
        """A device's own documents, newest first."""
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT id, subject, title, created_at FROM chapters"
                " WHERE owner_hash = ? ORDER BY id DESC",
                (owner_hash,),
            ).fetchall()
        return [ChapterSummary(**dict(row)) for row in rows]

    def chapter_owner(self, chapter_id: int) -> tuple[bool, str | None]:
        """(chapter exists, owning device hash or None for a class chapter)."""
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT owner_hash FROM chapters WHERE id = ?", (chapter_id,)
            ).fetchone()
        return (row is not None, row["owner_hash"] if row else None)

    def file_owner(self, file_id: int) -> tuple[bool, str | None]:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT c.owner_hash FROM files f JOIN chapters c ON c.id = f.chapter_id"
                " WHERE f.id = ?",
                (file_id,),
            ).fetchone()
        return (row is not None, row["owner_hash"] if row else None)

    def set_chunk_translation(
        self,
        chunk_id: int,
        text: str,
        original: str,
        lang: str,
        *,
        needs_review: bool,
        translated_by: str,
    ) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "UPDATE chunks SET text = ?, original_text = ?, original_lang = ?,"
                " needs_review = ?, translated_by = ? WHERE id = ?",
                (text, original, lang, int(needs_review), translated_by, chunk_id),
            )

    def student_documents_before(self, cutoff_iso: str | None) -> list[int]:
        """Ids of student-owned chapters created before `cutoff_iso` (all when None)."""
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT id FROM chapters WHERE owner_hash IS NOT NULL"
                " AND (? IS NULL OR created_at < ?)",
                (cutoff_iso, cutoff_iso),
            ).fetchall()
        return [int(r["id"]) for r in rows]

    def chapter_detail(self, chapter_id: int) -> ChapterDetail | None:
        with self.db.connect() as conn:
            chapter = conn.execute(
                "SELECT id, subject, title, created_at FROM chapters WHERE id = ?", (chapter_id,)
            ).fetchone()
            if chapter is None:
                return None
            files = conn.execute(
                "SELECT id, kind, filename, size_bytes FROM files WHERE chapter_id = ? ORDER BY id",
                (chapter_id,),
            ).fetchall()
            chunks = conn.execute(
                "SELECT id, source, page, text, original_text AS original, original_lang,"
                " needs_review, translated_by FROM chunks WHERE chapter_id = ?"
                " ORDER BY position, id",
                (chapter_id,),
            ).fetchall()
            sessions = conn.execute(
                _SESSION_SELECT + "WHERE s.chapter_id = ? ORDER BY s.id", (chapter_id,)
            ).fetchall()
            transcripts = [
                Transcript(session=_session(s), lines=self._lines(conn, s["id"])) for s in sessions
            ]
            ulr_row = conn.execute(
                "SELECT summary_json FROM chapter_ulr WHERE chapter_id = ?", (chapter_id,)
            ).fetchone()
        ulr_summary = UlrSummary.model_validate_json(ulr_row["summary_json"]) if ulr_row else None
        return ChapterDetail(
            **dict(chapter),
            files=[ChapterFile(**dict(f), url=f"/files/{f['id']}") for f in files],
            chunks=[Chunk(**dict(c)) for c in chunks],
            transcripts=transcripts,
            ulr_summary=ulr_summary,
        )

    def pdf_fingerprint(self, chapter_id: int) -> tuple[bool, str | None]:
        """(chapter exists, SHA-256 of its PDF if known)."""
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT pdf_sha256 FROM chapters WHERE id = ?", (chapter_id,)
            ).fetchone()
        return (row is not None, row["pdf_sha256"] if row else None)

    def chapter_chunks(self, chapter_id: int) -> tuple[bool, str | None, list[Chunk]]:
        """(chapter exists, pdf_sha256, stored chunks in chapter order)."""
        with self.db.connect() as conn:
            chapter = conn.execute(
                "SELECT pdf_sha256 FROM chapters WHERE id = ?", (chapter_id,)
            ).fetchone()
            if chapter is None:
                return (False, None, [])
            rows = conn.execute(
                "SELECT id, source, page, text, original_text AS original, original_lang,"
                " needs_review, translated_by FROM chunks WHERE chapter_id = ?"
                " ORDER BY position, id",
                (chapter_id,),
            ).fetchall()
        return (True, chapter["pdf_sha256"], [Chunk(**dict(row)) for row in rows])

    def save_attempts(self, attempts: list[QuizAttempt]) -> None:
        """Stores attempts; ones already stored (same id) are left as they were."""
        with self.db.connect() as conn:
            conn.executemany(
                "INSERT OR IGNORE INTO quiz_attempts"
                " (id, chapter_id, question_id, chosen_index, correct, answered_at, received_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                [
                    (
                        a.id,
                        a.chapter_id,
                        a.question_id,
                        a.chosen_index,
                        int(a.correct),
                        a.answered_at,
                        now_iso(),
                    )
                    for a in attempts
                ],
            )

    def stored_file(self, file_id: int) -> StoredFile | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT filename, stored_name, media_type FROM files WHERE id = ?", (file_id,)
            ).fetchone()
        return StoredFile(**dict(row)) if row else None

    # ---- sessions ----

    def create_session(self, chapter_id: int) -> SessionSummary | None:
        """Starts a session; None if the chapter does not exist."""
        with self.db.connect() as conn:
            # A student's own document is never taught to a class.
            exists = conn.execute(
                "SELECT 1 FROM chapters WHERE id = ? AND owner_hash IS NULL", (chapter_id,)
            ).fetchone()
            if exists is None:
                return None
            live = conn.execute(
                "SELECT id FROM sessions WHERE chapter_id = ? AND status = 'live'", (chapter_id,)
            ).fetchone()
            if live is not None:
                raise SessionAlreadyLiveError(live["id"])
            cursor = conn.execute(
                "INSERT INTO sessions (chapter_id, status, started_at) VALUES (?, 'live', ?)",
                (chapter_id, now_iso()),
            )
            row = conn.execute(_SESSION_SELECT + "WHERE s.id = ?", (cursor.lastrowid,)).fetchone()
        return _session(row)

    def session(self, session_id: int) -> SessionSummary | None:
        with self.db.connect() as conn:
            row = conn.execute(_SESSION_SELECT + "WHERE s.id = ?", (session_id,)).fetchone()
        return _session(row) if row else None

    def list_sessions(self, status: SessionStatus) -> list[SessionSummary]:
        with self.db.connect() as conn:
            rows = conn.execute(
                _SESSION_SELECT + "WHERE s.status = ? ORDER BY s.id DESC", (status,)
            ).fetchall()
        return [_session(row) for row in rows]

    def add_line(self, session_id: int, line: TranscriptLine) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "INSERT INTO transcript_lines (session_id, seq, text, offset_ms)"
                " VALUES (?, ?, ?, ?)",
                (session_id, line.seq, line.text, line.offset_ms),
            )

    def append_lines(
        self, session_id: int, entries: list[tuple[str, int]]
    ) -> list[TranscriptLine] | None:
        """Atomically assigns sequential seq numbers and monotonic offsets for live captions."""
        if not entries:
            session = self.session(session_id)
            if session is None:
                return None
            if session.status != "live":
                raise SessionNotLiveError(session_id)
            return []
        conn = sqlite3.connect(self.db.path, timeout=5.0, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT status FROM sessions WHERE id = ?", (session_id,)).fetchone()
            if row is None:
                conn.execute("ROLLBACK")
                return None
            if row["status"] != "live":
                conn.execute("ROLLBACK")
                raise SessionNotLiveError(session_id)
            (last_seq, last_offset) = conn.execute(
                "SELECT COALESCE(MAX(seq), 0), COALESCE(MAX(offset_ms), 0)"
                " FROM transcript_lines WHERE session_id = ?",
                (session_id,),
            ).fetchone()
            seq = int(last_seq)
            prev_offset = int(last_offset)
            inserted: list[TranscriptLine] = []
            for raw_text, offset_ms in entries:
                text = " ".join(raw_text.split()).strip()
                if not text:
                    continue
                seq += 1
                safe_offset = max(0, offset_ms, prev_offset)
                prev_offset = safe_offset
                conn.execute(
                    "INSERT INTO transcript_lines (session_id, seq, text, offset_ms)"
                    " VALUES (?, ?, ?, ?)",
                    (session_id, seq, text, safe_offset),
                )
                inserted.append(TranscriptLine(seq=seq, text=text, offset_ms=safe_offset))
            conn.execute("COMMIT")
            return inserted
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    def lines(self, session_id: int) -> list[TranscriptLine]:
        with self.db.connect() as conn:
            return self._lines(conn, session_id)

    def end_session(self, session_id: int) -> SessionSummary | None:
        """Marks the session ended and indexes its transcript as chapter chunks. Idempotent."""
        with self.db.connect() as conn:
            row = conn.execute(_SESSION_SELECT + "WHERE s.id = ?", (session_id,)).fetchone()
            if row is None:
                return None
            if row["status"] == "live":
                self._finish(conn, row["id"], row["chapter_id"])
                row = conn.execute(_SESSION_SELECT + "WHERE s.id = ?", (session_id,)).fetchone()
        return _session(row)

    def end_orphaned_sessions(self) -> int:
        """Ends sessions left live by a server restart; returns how many."""
        with self.db.connect() as conn:
            rows = conn.execute("SELECT id, chapter_id FROM sessions WHERE status = 'live'")
            orphans = rows.fetchall()
            for row in orphans:
                self._finish(conn, row["id"], row["chapter_id"])
        return len(orphans)

    @staticmethod
    def _lines(conn: sqlite3.Connection, session_id: int) -> list[TranscriptLine]:
        rows = conn.execute(
            "SELECT seq, text, offset_ms, corrected FROM transcript_lines"
            " WHERE session_id = ? ORDER BY seq",
            (session_id,),
        ).fetchall()
        return [
            TranscriptLine(**{**dict(row), "corrected": bool(row["corrected"])}) for row in rows
        ]

    def _finish(self, conn: sqlite3.Connection, session_id: int, chapter_id: int) -> None:
        conn.execute(
            "UPDATE sessions SET status = 'ended', ended_at = ? WHERE id = ?",
            (now_iso(), session_id),
        )
        conn.execute("DELETE FROM session_devices WHERE session_id = ?", (session_id,))
        self._index_transcript(conn, session_id, chapter_id)

    def _index_transcript(self, conn: sqlite3.Connection, session_id: int, chapter_id: int) -> None:
        """(Re)builds the session's transcript chunks, so the tutor can search what was said."""
        conn.execute(
            "DELETE FROM chunks WHERE source = 'transcript' AND session_id = ?", (session_id,)
        )
        transcript = "\n".join(line.text for line in self._lines(conn, session_id))
        (next_position,) = conn.execute(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM chunks WHERE chapter_id = ?",
            (chapter_id,),
        ).fetchone()
        conn.executemany(
            "INSERT INTO chunks (chapter_id, source, page, session_id, position, text)"
            " VALUES (?, 'transcript', NULL, ?, ?, ?)",
            [
                (chapter_id, session_id, next_position + i, chunk.text)
                for i, chunk in enumerate(chunk_notes(transcript))
            ],
        )

    # ---- devices following a class (student server writes, teacher console reads) ----

    def add_device(self, session_id: int, device_id: str, label: str, joined_at: str) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO session_devices (session_id, device_id, label, joined_at)"
                " VALUES (?, ?, ?, ?)",
                (session_id, device_id, label, joined_at),
            )

    def remove_device(self, session_id: int, device_id: str) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "DELETE FROM session_devices WHERE session_id = ? AND device_id = ?",
                (session_id, device_id),
            )

    def devices(self, session_id: int) -> list[ConnectedDevice]:
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT device_id AS id, label, joined_at FROM session_devices"
                " WHERE session_id = ? ORDER BY joined_at, device_id",
                (session_id,),
            ).fetchall()
        return [ConnectedDevice(**dict(row)) for row in rows]

    # ---- teacher edits ----

    def correct_line(self, session_id: int, seq: int, text: str) -> TranscriptLine | None:
        """Corrects one transcript line and re-indexes the transcript for the tutor."""
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT s.chapter_id, s.status FROM sessions s WHERE s.id = ?", (session_id,)
            ).fetchone()
            if row is None:
                return None
            cursor = conn.execute(
                "UPDATE transcript_lines SET text = ?, corrected = 1"
                " WHERE session_id = ? AND seq = ?",
                (text, session_id, seq),
            )
            if cursor.rowcount == 0:
                return None
            if row["status"] == "ended":
                self._index_transcript(conn, session_id, row["chapter_id"])
            line = conn.execute(
                "SELECT seq, text, offset_ms, corrected FROM transcript_lines"
                " WHERE session_id = ? AND seq = ?",
                (session_id, seq),
            ).fetchone()
        return TranscriptLine(**{**dict(line), "corrected": True})

    def add_file(self, chapter_id: int, file: NewFile) -> ChapterFile | None:
        with self.db.connect() as conn:
            exists = conn.execute(
                "SELECT 1 FROM chapters WHERE id = ? AND owner_hash IS NULL", (chapter_id,)
            ).fetchone()
            if exists is None:
                return None
            cursor = conn.execute(
                "INSERT INTO files"
                " (chapter_id, kind, filename, stored_name, media_type, size_bytes)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                (
                    chapter_id,
                    file.kind,
                    file.filename,
                    file.stored_name,
                    file.media_type,
                    file.size_bytes,
                ),
            )
            file_id = cursor.lastrowid
        if file_id is None:
            raise sqlite3.DatabaseError("File insert returned no id")
        return ChapterFile(
            id=file_id,
            kind=file.kind,
            filename=file.filename,
            url=f"/files/{file_id}",
            size_bytes=file.size_bytes,
        )

    def verified_labels(self, pdf_sha256: str | None) -> dict[tuple[str, str], tuple[str, str]]:
        """(diagram id, node id) -> (label, short label) for labels a teacher has checked."""
        if not pdf_sha256:
            return {}
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT diagram_id, node_id, label, label_short FROM diagram_labels"
                " WHERE pdf_sha256 = ?",
                (pdf_sha256,),
            ).fetchall()
        return {(r["diagram_id"], r["node_id"]): (r["label"], r["label_short"]) for r in rows}

    def verify_label(
        self, pdf_sha256: str, diagram_id: str, node_id: str, label: str, label_short: str
    ) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO diagram_labels"
                " (pdf_sha256, diagram_id, node_id, label, label_short, verified_at)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                (pdf_sha256, diagram_id, node_id, label, label_short, now_iso()),
            )

    def verified_edges(
        self, pdf_sha256: str | None
    ) -> dict[tuple[str, str], tuple[str | None, bool]]:
        """(diagram id, edge id) -> (connection_type, verified) for teacher-checked edges."""
        if not pdf_sha256:
            return {}
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT diagram_id, edge_id, connection_type, verified FROM diagram_edges"
                " WHERE pdf_sha256 = ?",
                (pdf_sha256,),
            ).fetchall()
        return {
            (r["diagram_id"], r["edge_id"]): (r["connection_type"], bool(r["verified"]))
            for r in rows
        }

    def verify_edge(
        self,
        pdf_sha256: str,
        diagram_id: str,
        edge_id: str,
        connection_type: str | None,
        verified: bool = True,
    ) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO diagram_edges"
                " (pdf_sha256, diagram_id, edge_id, connection_type, verified, verified_at)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                (
                    pdf_sha256,
                    diagram_id,
                    edge_id,
                    connection_type,
                    1 if verified else 0,
                    now_iso(),
                ),
            )

    def save_extracted_diagrams(self, pdf_sha256: str, diagrams: list[Diagram]) -> None:
        with self.db.connect() as conn:
            for diagram in diagrams:
                conn.execute(
                    "INSERT OR REPLACE INTO chapter_diagrams"
                    " (pdf_sha256, diagram_id, diagram_json, created_at)"
                    " VALUES (?, ?, ?, ?)",
                    (pdf_sha256, diagram.id, diagram.model_dump_json(), now_iso()),
                )

    def extracted_diagrams(self, pdf_sha256: str | None) -> list[Diagram]:
        if not pdf_sha256:
            return []
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT diagram_json FROM chapter_diagrams"
                " WHERE pdf_sha256 = ? ORDER BY diagram_id",
                (pdf_sha256,),
            ).fetchall()
        return [Diagram.model_validate_json(row["diagram_json"]) for row in rows]

    # ---- class insights (aggregate only) ----

    def answers_by_question(self, chapter_id: int) -> dict[str, tuple[int, int]]:
        """question id -> (answers, correct) across every device. No per-device data."""
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT question_id, COUNT(*) AS answers, SUM(correct) AS correct"
                " FROM quiz_attempts WHERE chapter_id = ? GROUP BY question_id",
                (chapter_id,),
            ).fetchall()
        return {r["question_id"]: (int(r["answers"]), int(r["correct"] or 0)) for r in rows}

    def totals(self) -> tuple[int, int, int, int]:
        """(chapters, classes held, answers, correct answers)."""
        with self.db.connect() as conn:
            (chapters,) = conn.execute(
                "SELECT COUNT(*) FROM chapters WHERE owner_hash IS NULL"
            ).fetchone()
            (classes,) = conn.execute("SELECT COUNT(*) FROM sessions").fetchone()
            answers, correct = conn.execute(
                "SELECT COUNT(*), COALESCE(SUM(correct), 0) FROM quiz_attempts"
            ).fetchone()
        return int(chapters), int(classes), int(answers), int(correct)

    def recent_chapters(self, limit: int = 5) -> list[ChapterSummary]:
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT id, subject, title, created_at FROM chapters"
                " WHERE owner_hash IS NULL ORDER BY id DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [ChapterSummary(**dict(row)) for row in rows]

    # ---- teacher PIN and logins ----

    def pin_hash(self) -> str | None:
        with self.db.connect() as conn:
            row = conn.execute("SELECT pin_hash FROM teacher_pin WHERE id = 1").fetchone()
        return row["pin_hash"] if row else None

    def set_pin_hash(self, pin_hash: str) -> bool:
        """Stores the first PIN. False if one is already set (setup runs once)."""
        with self.db.connect() as conn:
            cursor = conn.execute(
                "INSERT OR IGNORE INTO teacher_pin (id, pin_hash, created_at) VALUES (1, ?, ?)",
                (pin_hash, now_iso()),
            )
        return cursor.rowcount == 1

    def reset_pin(self) -> None:
        with self.db.connect() as conn:
            conn.execute("DELETE FROM teacher_pin")
            conn.execute("DELETE FROM teacher_sessions")

    def add_login(self, token_hash: str, csrf_token: str, expires_at: str) -> None:
        with self.db.connect() as conn:
            conn.execute("DELETE FROM teacher_sessions WHERE expires_at <= ?", (now_iso(),))
            conn.execute(
                "INSERT INTO teacher_sessions (token_hash, csrf_token, created_at, expires_at)"
                " VALUES (?, ?, ?, ?)",
                (token_hash, csrf_token, now_iso(), expires_at),
            )

    def login(self, token_hash: str) -> str | None:
        """The CSRF token of a live login, or None if unknown or expired."""
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT csrf_token FROM teacher_sessions WHERE token_hash = ? AND expires_at > ?",
                (token_hash, now_iso()),
            ).fetchone()
        return row["csrf_token"] if row else None

    def remove_login(self, token_hash: str) -> None:
        with self.db.connect() as conn:
            conn.execute("DELETE FROM teacher_sessions WHERE token_hash = ?", (token_hash,))

    # ---- ULR metadata and OCR cache ----

    def save_chapter_ulr(self, chapter_id: int, ulr: UlrDocument) -> None:
        stored = ulr.model_copy(update={"chapter_id": chapter_id})
        summary_json = stored.summary().model_dump_json()
        with self.db.connect() as conn:
            conn.execute(
                "INSERT INTO chapter_ulr"
                " (chapter_id, schema_version, ulr_json, summary_json, created_at)"
                " VALUES (?, ?, ?, ?, ?)"
                " ON CONFLICT(chapter_id) DO UPDATE SET"
                " schema_version = excluded.schema_version,"
                " ulr_json = excluded.ulr_json,"
                " summary_json = excluded.summary_json,"
                " created_at = excluded.created_at",
                (
                    chapter_id,
                    stored.schema_version,
                    stored.model_dump_json(),
                    summary_json,
                    now_iso(),
                ),
            )

    def chapter_ulr(self, chapter_id: int) -> UlrDocument | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT ulr_json FROM chapter_ulr WHERE chapter_id = ?", (chapter_id,)
            ).fetchone()
        if row is None:
            return None
        return UlrDocument.model_validate_json(row["ulr_json"])

    def get_ocr_cache(self, cache_key: str) -> CachedPageOcr | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT text, confidence, uncertain, uncertainty_reason, blocks_json"
                " FROM page_ocr_cache WHERE cache_key = ?",
                (cache_key,),
            ).fetchone()
        if row is None:
            return None
        return CachedPageOcr(
            text=row["text"],
            confidence=float(row["confidence"]),
            uncertain=bool(row["uncertain"]),
            uncertainty_reason=row["uncertainty_reason"],
            blocks_json=row["blocks_json"],
        )

    def put_ocr_cache(
        self,
        cache_key: str,
        page_sha256: str,
        ocr_language: str,
        dpi: int,
        entry: CachedPageOcr,
    ) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "INSERT INTO page_ocr_cache"
                " (cache_key, page_sha256, ocr_language, dpi, text, confidence,"
                "  uncertain, uncertainty_reason, blocks_json, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(cache_key) DO UPDATE SET"
                " text = excluded.text,"
                " confidence = excluded.confidence,"
                " uncertain = excluded.uncertain,"
                " uncertainty_reason = excluded.uncertainty_reason,"
                " blocks_json = excluded.blocks_json,"
                " created_at = excluded.created_at",
                (
                    cache_key,
                    page_sha256,
                    ocr_language,
                    dpi,
                    entry.text,
                    entry.confidence,
                    1 if entry.uncertain else 0,
                    entry.uncertainty_reason,
                    entry.blocks_json,
                    now_iso(),
                ),
            )

    # ---- persistent upload jobs, quizzes, and maintenance ----

    def delete_chapter(self, chapter_id: int) -> list[str] | None:
        """Delete a chapter and cascade its children; returns stored filenames to unlink."""
        with self.db.connect() as conn:
            row = conn.execute("SELECT 1 FROM chapters WHERE id = ?", (chapter_id,)).fetchone()
            if row is None:
                return None
            files = [
                str(r["stored_name"])
                for r in conn.execute(
                    "SELECT stored_name FROM files WHERE chapter_id = ?", (chapter_id,)
                ).fetchall()
            ]
            conn.execute("DELETE FROM chapters WHERE id = ?", (chapter_id,))
            return files

    def upsert_upload_job(self, job: UploadJobStatus) -> None:
        now = now_iso()
        with self.db.connect() as conn:
            conn.execute(
                "INSERT INTO upload_jobs"
                " (job_id, status, stage, current_page, total_pages, ocr_pages, message,"
                "  chapter_id, error, created_at, updated_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(job_id) DO UPDATE SET"
                " status = excluded.status,"
                " stage = excluded.stage,"
                " current_page = excluded.current_page,"
                " total_pages = excluded.total_pages,"
                " ocr_pages = excluded.ocr_pages,"
                " message = excluded.message,"
                " chapter_id = excluded.chapter_id,"
                " error = excluded.error,"
                " updated_at = excluded.updated_at",
                (
                    job.job_id,
                    job.status,
                    job.stage,
                    job.current_page,
                    job.total_pages,
                    job.ocr_pages,
                    job.message,
                    job.chapter_id,
                    job.error,
                    now,
                    now,
                ),
            )

    def fail_interrupted_upload_jobs(self) -> int:
        """Jobs left queued or processing by a stopped server can never finish.
        shortcut: both servers share the table, so a restart of one also marks the other's running
        jobs; their next progress update corrects the row. Tag jobs by server if that matters."""
        with self.db.connect() as conn:
            cursor = conn.execute(
                "UPDATE upload_jobs SET status = 'error', stage = 'error',"
                " error = 'Server restarted before this finished. Upload the file again.',"
                " message = 'Processing stopped.', updated_at = ?"
                " WHERE status IN ('queued', 'processing')",
                (now_iso(),),
            )
            return cursor.rowcount

    def get_upload_job(self, job_id: str) -> UploadJobStatus | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT job_id, status, stage, current_page, total_pages, ocr_pages,"
                " message, chapter_id, error FROM upload_jobs WHERE job_id = ?",
                (job_id,),
            ).fetchone()
        if row is None:
            return None
        chapter = (
            self.chapter_detail(int(row["chapter_id"]))
            if row["status"] == "done" and row["chapter_id"] is not None
            else None
        )
        return UploadJobStatus(
            job_id=row["job_id"],
            status=row["status"],
            stage=row["stage"],
            current_page=int(row["current_page"]),
            total_pages=int(row["total_pages"]),
            ocr_pages=int(row["ocr_pages"]),
            message=row["message"],
            chapter_id=row["chapter_id"],
            chapter=chapter,
            error=row["error"],
        )

    def save_chapter_quiz(
        self,
        chapter_id: int,
        questions: list[QuizQuestion],
        *,
        origin: str,
        model_name: str | None = None,
        verified: bool = False,
    ) -> bool:
        now = now_iso()
        payload = json.dumps([q.model_dump() for q in questions])
        with self.db.connect() as conn:
            exists = conn.execute("SELECT 1 FROM chapters WHERE id = ?", (chapter_id,)).fetchone()
            if exists is None:
                return False
            conn.execute(
                "INSERT INTO chapter_quizzes"
                " (chapter_id, questions_json, origin, model_name,"
                "  verified, created_at, updated_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(chapter_id) DO UPDATE SET"
                " questions_json = excluded.questions_json,"
                " origin = excluded.origin,"
                " model_name = excluded.model_name,"
                " verified = excluded.verified,"
                " updated_at = excluded.updated_at",
                (chapter_id, payload, origin, model_name, 1 if verified else 0, now, now),
            )
        return True

    def chapter_quiz(self, chapter_id: int) -> tuple[list[QuizQuestion], str, bool] | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT questions_json, origin, verified FROM chapter_quizzes WHERE chapter_id = ?",
                (chapter_id,),
            ).fetchone()
        if row is None:
            return None
        raw = json.loads(row["questions_json"])
        questions = [QuizQuestion.model_validate(item) for item in raw]
        return questions, str(row["origin"]), bool(row["verified"])

    # ---- content review (Spec2 §7.1) ----

    def review_chunks(self, chapter_id: int, uncertain_pages: list[int]) -> list[Chunk]:
        """Chunks to check: flagged translations and text on low-confidence OCR pages."""
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT id, source, page, text, original_text AS original, original_lang,"
                " needs_review, translated_by FROM chunks WHERE chapter_id = ? AND"
                " (needs_review = 1 OR page IN (SELECT value FROM json_each(?)))"
                " ORDER BY position, id",
                (chapter_id, json.dumps(uncertain_pages)),
            ).fetchall()
        return [Chunk(**dict(r)) for r in rows]

    def correct_chunk(self, chapter_id: int, chunk_id: int, text: str) -> Chunk | None:
        """A teacher's correction; the tutor's search reads chunks live, so it is re-indexed."""
        with self.db.connect() as conn:
            cursor = conn.execute(
                "UPDATE chunks SET text = ?, needs_review = 0 WHERE id = ? AND chapter_id = ?",
                (text, chunk_id, chapter_id),
            )
            if cursor.rowcount == 0:
                return None
            row = conn.execute(
                "SELECT id, source, page, text, original_text AS original, original_lang,"
                " needs_review, translated_by FROM chunks WHERE id = ?",
                (chunk_id,),
            ).fetchone()
        return Chunk(**dict(row))

    # ---- lesson notes and runtime settings ----

    def save_notes(
        self,
        *,
        owner_kind: str,
        owner_ref: str | None,
        session_id: int | None,
        chapter_id: int | None,
        notes: LessonNotes,
        model: str,
        dropped_points: int,
    ) -> SavedNotes:
        created = now_iso()
        payload = json.dumps(
            {"notes": notes.model_dump(), "dropped_points": dropped_points}, ensure_ascii=False
        )
        with self.db.connect() as conn:
            cursor = conn.execute(
                "INSERT INTO notes (owner_kind, owner_ref, session_id, chapter_id, title, json,"
                " created_at, model, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ready')",
                (
                    owner_kind,
                    owner_ref,
                    session_id,
                    chapter_id,
                    notes.title,
                    payload,
                    created,
                    model,
                ),
            )
            note_id = cursor.lastrowid
        if note_id is None:
            raise sqlite3.DatabaseError("Notes insert returned no id")
        return SavedNotes(
            id=note_id,
            owner_kind="teacher" if owner_kind == "teacher" else "student",
            session_id=session_id,
            chapter_id=chapter_id,
            created_at=created,
            model=model,
            notes=notes,
            dropped_points=dropped_points,
        )

    def chapter_notes(self, chapter_id: int) -> list[SavedNotes]:
        """Notes attached to a chapter, newest first. Callers check who may see the chapter."""
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT id, owner_kind, session_id, chapter_id, created_at, model, json FROM notes"
                " WHERE chapter_id = ? AND status = 'ready' ORDER BY id DESC",
                (chapter_id,),
            ).fetchall()
        out: list[SavedNotes] = []
        for row in rows:
            stored = json.loads(row["json"])
            out.append(
                SavedNotes(
                    id=row["id"],
                    owner_kind=row["owner_kind"],
                    session_id=row["session_id"],
                    chapter_id=row["chapter_id"],
                    created_at=row["created_at"],
                    model=row["model"],
                    notes=LessonNotes.model_validate(stored["notes"]),
                    dropped_points=int(stored.get("dropped_points", 0)),
                )
            )
        return out

    def setting(self, key: str) -> str | None:
        with self.db.connect() as conn:
            row = conn.execute("SELECT value FROM server_settings WHERE key = ?", (key,)).fetchone()
        return str(row["value"]) if row else None

    def set_setting(self, key: str, value: str) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "INSERT INTO server_settings (key, value, updated_at) VALUES (?, ?, ?)"
                " ON CONFLICT(key) DO UPDATE SET value = excluded.value,"
                " updated_at = excluded.updated_at",
                (key, value, now_iso()),
            )

    def append_chunks(self, chapter_id: int, source: str, texts: list[str]) -> list[Chunk]:
        """Adds text to the end of a chapter (a student's recording transcript)."""
        with self.db.connect() as conn:
            (start,) = conn.execute(
                "SELECT COALESCE(MAX(position) + 1, 0) FROM chunks WHERE chapter_id = ?",
                (chapter_id,),
            ).fetchone()
            ids = [
                conn.execute(
                    "INSERT INTO chunks (chapter_id, source, page, position, text)"
                    " VALUES (?, ?, NULL, ?, ?)",
                    (chapter_id, source, start + i, text),
                ).lastrowid
                for i, text in enumerate(texts)
            ]
        return [
            Chunk(id=int(i or 0), source="transcript", page=None, text=t)
            for i, t in zip(ids, texts, strict=True)
        ]

    # ---- sign lexicon ----

    def sign_clips(self, language: str) -> list[SignClip]:
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT id, language, gloss, verified_at FROM sign_lexicon"
                " WHERE language = ? ORDER BY gloss",
                (language,),
            ).fetchall()
        return [SignClip(**dict(r), url=f"/api/sign/clips/{r['id']}") for r in rows]

    def sign_clip_file(self, clip_id: int) -> tuple[str, str] | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT stored_name, media_type FROM sign_lexicon WHERE id = ?", (clip_id,)
            ).fetchone()
        return (row["stored_name"], row["media_type"]) if row else None

    def save_sign_clip(
        self, language: str, gloss: str, stored_name: str, media_type: str
    ) -> tuple[SignClip, str | None]:
        """Adds or replaces the clip for a gloss; returns it and the replaced file's name."""
        with self.db.connect() as conn:
            old = conn.execute(
                "SELECT stored_name FROM sign_lexicon WHERE language = ? AND gloss = ?",
                (language, gloss),
            ).fetchone()
            conn.execute(
                "INSERT INTO sign_lexicon (language, gloss, stored_name, media_type, verified_at)"
                " VALUES (?, ?, ?, ?, ?) ON CONFLICT(language, gloss) DO UPDATE SET"
                " stored_name = excluded.stored_name, media_type = excluded.media_type,"
                " verified_at = excluded.verified_at",
                (language, gloss, stored_name, media_type, now_iso()),
            )
        clip = next(c for c in self.sign_clips(language) if c.gloss == gloss)
        return clip, (str(old["stored_name"]) if old else None)

    def delete_sign_clip(self, clip_id: int) -> str | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT stored_name FROM sign_lexicon WHERE id = ?", (clip_id,)
            ).fetchone()
            conn.execute("DELETE FROM sign_lexicon WHERE id = ?", (clip_id,))
        return str(row["stored_name"]) if row else None

    def prune_expired_logins(self) -> int:
        with self.db.connect() as conn:
            cursor = conn.execute(
                "DELETE FROM teacher_sessions WHERE expires_at <= ?", (now_iso(),)
            )
        return int(cursor.rowcount)

    def end_stale_live_sessions(self, *, max_age_hours: int = 24) -> int:
        cutoff = (datetime.now(UTC) - timedelta(hours=max(1, max_age_hours))).isoformat(
            timespec="seconds"
        )
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT id, chapter_id FROM sessions WHERE status = 'live' AND started_at <= ?",
                (cutoff,),
            ).fetchall()
            for row in rows:
                self._finish(conn, row["id"], row["chapter_id"])
        return len(rows)

    # ---- multi-stage diagram crops, cache, and persistent jobs ----

    def save_diagram_crop(
        self,
        *,
        doc_sha256: str,
        diagram_id: str,
        page: int,
        source_type: str,
        section_label: str | None,
        bbox: DiagramBox | None,
        detection_method: str,
        detection_confidence: float,
        crop_hash: str,
        crop_stored_name: str,
        vector_summary_json: str | None = None,
    ) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "INSERT INTO diagram_crops"
                " (doc_sha256, diagram_id, page, source_type, section_label, bbox_json,"
                "  detection_method, detection_confidence, crop_hash, crop_stored_name,"
                "  vector_summary_json, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(doc_sha256, diagram_id) DO UPDATE SET"
                " page = excluded.page,"
                " source_type = excluded.source_type,"
                " section_label = excluded.section_label,"
                " bbox_json = excluded.bbox_json,"
                " detection_method = excluded.detection_method,"
                " detection_confidence = excluded.detection_confidence,"
                " crop_hash = excluded.crop_hash,"
                " crop_stored_name = excluded.crop_stored_name,"
                " vector_summary_json = excluded.vector_summary_json,"
                " created_at = excluded.created_at",
                (
                    doc_sha256,
                    diagram_id,
                    page,
                    source_type,
                    section_label,
                    bbox.model_dump_json() if bbox is not None else None,
                    detection_method,
                    detection_confidence,
                    crop_hash,
                    crop_stored_name,
                    vector_summary_json,
                    now_iso(),
                ),
            )

    @staticmethod
    def _row_to_crop(row: sqlite3.Row) -> StoredDiagramCrop:
        bbox = DiagramBox.model_validate_json(row["bbox_json"]) if row["bbox_json"] else None
        return StoredDiagramCrop(
            doc_sha256=str(row["doc_sha256"]),
            diagram_id=str(row["diagram_id"]),
            page=int(row["page"]),
            source_type=str(row["source_type"]),
            section_label=row["section_label"],
            bbox=bbox,
            detection_method=str(row["detection_method"]),
            detection_confidence=float(row["detection_confidence"]),
            crop_hash=str(row["crop_hash"]),
            crop_stored_name=str(row["crop_stored_name"]),
            vector_summary_json=row["vector_summary_json"],
            created_at=str(row["created_at"]),
        )

    def get_diagram_crop(self, doc_sha256: str | None, diagram_id: str) -> StoredDiagramCrop | None:
        if not doc_sha256:
            return None
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT doc_sha256, diagram_id, page, source_type, section_label, bbox_json,"
                " detection_method, detection_confidence, crop_hash, crop_stored_name,"
                " vector_summary_json, created_at"
                " FROM diagram_crops WHERE doc_sha256 = ? AND diagram_id = ?",
                (doc_sha256, diagram_id),
            ).fetchone()
        return self._row_to_crop(row) if row else None

    def list_diagram_crops(
        self, doc_sha256: str | None, page: int | None = None
    ) -> list[StoredDiagramCrop]:
        if not doc_sha256:
            return []
        with self.db.connect() as conn:
            if page is None:
                rows = conn.execute(
                    "SELECT doc_sha256, diagram_id, page, source_type, section_label, bbox_json,"
                    " detection_method, detection_confidence, crop_hash, crop_stored_name,"
                    " vector_summary_json, created_at"
                    " FROM diagram_crops WHERE doc_sha256 = ? ORDER BY page, diagram_id",
                    (doc_sha256,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT doc_sha256, diagram_id, page, source_type, section_label, bbox_json,"
                    " detection_method, detection_confidence, crop_hash, crop_stored_name,"
                    " vector_summary_json, created_at"
                    " FROM diagram_crops WHERE doc_sha256 = ? AND page = ? ORDER BY diagram_id",
                    (doc_sha256, page),
                ).fetchall()
        return [self._row_to_crop(row) for row in rows]

    def get_diagram_cache(self, cache_key: str) -> Diagram | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT diagram_json FROM diagram_analysis_cache WHERE cache_key = ?",
                (cache_key,),
            ).fetchone()
        if row is None:
            return None
        return Diagram.model_validate_json(row["diagram_json"])

    def put_diagram_cache(
        self,
        *,
        cache_key: str,
        doc_sha256: str,
        page: int,
        crop_hash: str,
        pipeline_version: str,
        model_id: str,
        status: DiagramAnalysisStatus,
        diagram: Diagram,
        processing_ms: int | None,
    ) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "INSERT INTO diagram_analysis_cache"
                " (cache_key, doc_sha256, page, crop_hash, pipeline_version, model_id,"
                "  status, diagram_json, processing_ms, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(cache_key) DO UPDATE SET"
                " status = excluded.status,"
                " diagram_json = excluded.diagram_json,"
                " processing_ms = excluded.processing_ms,"
                " created_at = excluded.created_at",
                (
                    cache_key,
                    doc_sha256,
                    page,
                    crop_hash,
                    pipeline_version,
                    model_id,
                    status,
                    diagram.model_dump_json(),
                    processing_ms,
                    now_iso(),
                ),
            )

    def save_extracted_diagram(self, pdf_sha256: str, diagram: Diagram) -> None:
        self.save_extracted_diagrams(pdf_sha256, [diagram])

    def upsert_diagram_job(self, job: DiagramAnalysisJob) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "INSERT INTO diagram_jobs"
                " (job_id, chapter_id, doc_sha256, diagram_id, page, crop_hash,"
                "  status, stage_detail, error_code, error_message, cached,"
                "  processing_ms, created_at, updated_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(job_id) DO UPDATE SET"
                " crop_hash = excluded.crop_hash,"
                " status = excluded.status,"
                " stage_detail = excluded.stage_detail,"
                " error_code = excluded.error_code,"
                " error_message = excluded.error_message,"
                " cached = excluded.cached,"
                " processing_ms = excluded.processing_ms,"
                " updated_at = excluded.updated_at",
                (
                    job.job_id,
                    job.chapter_id,
                    job.doc_sha256,
                    job.diagram_id,
                    job.page,
                    job.crop_hash,
                    job.status,
                    job.stage_detail,
                    job.error_code,
                    job.error_message,
                    1 if job.cached else 0,
                    job.processing_ms,
                    job.created_at,
                    job.updated_at,
                ),
            )

    @staticmethod
    def _row_to_diagram_job(row: sqlite3.Row) -> DiagramAnalysisJob:
        return DiagramAnalysisJob(
            job_id=str(row["job_id"]),
            chapter_id=int(row["chapter_id"]),
            doc_sha256=str(row["doc_sha256"]),
            diagram_id=str(row["diagram_id"]),
            page=int(row["page"]),
            crop_hash=row["crop_hash"],
            status=row["status"],
            stage_detail=str(row["stage_detail"]),
            error_code=row["error_code"],
            error_message=row["error_message"],
            cached=bool(row["cached"]),
            processing_ms=row["processing_ms"],
            created_at=str(row["created_at"]),
            updated_at=str(row["updated_at"]),
        )

    def get_diagram_job(self, job_id: str) -> DiagramAnalysisJob | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT job_id, chapter_id, doc_sha256, diagram_id, page, crop_hash,"
                " status, stage_detail, error_code, error_message, cached,"
                " processing_ms, created_at, updated_at"
                " FROM diagram_jobs WHERE job_id = ?",
                (job_id,),
            ).fetchone()
        return self._row_to_diagram_job(row) if row else None

    def list_diagram_jobs(self, chapter_id: int) -> list[DiagramAnalysisJob]:
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT job_id, chapter_id, doc_sha256, diagram_id, page, crop_hash,"
                " status, stage_detail, error_code, error_message, cached,"
                " processing_ms, created_at, updated_at"
                " FROM diagram_jobs WHERE chapter_id = ? ORDER BY updated_at DESC",
                (chapter_id,),
            ).fetchall()
        return [self._row_to_diagram_job(row) for row in rows]

    def find_active_diagram_job(
        self, chapter_id: int, diagram_id: str
    ) -> DiagramAnalysisJob | None:
        active = (
            "queued",
            "rendering_page",
            "detecting_diagram",
            "extracting_labels",
            "running_local_vision",
            "building_relationships",
            "validating_results",
        )
        placeholders = ",".join("?" for _ in active)
        with self.db.connect() as conn:
            row = conn.execute(
                f"SELECT job_id, chapter_id, doc_sha256, diagram_id, page, crop_hash,"  # noqa: S608
                f" status, stage_detail, error_code, error_message, cached,"
                f" processing_ms, created_at, updated_at"
                f" FROM diagram_jobs WHERE chapter_id = ? AND diagram_id = ?"
                f" AND status IN ({placeholders})"
                f" ORDER BY created_at DESC LIMIT 1",
                (chapter_id, diagram_id, *active),
            ).fetchone()
        return self._row_to_diagram_job(row) if row else None

    def fail_interrupted_diagram_jobs(self) -> int:
        active = (
            "queued",
            "rendering_page",
            "detecting_diagram",
            "extracting_labels",
            "running_local_vision",
            "building_relationships",
            "validating_results",
        )
        placeholders = ",".join("?" for _ in active)
        with self.db.connect() as conn:
            cursor = conn.execute(
                f"UPDATE diagram_jobs SET status = 'failed',"  # noqa: S608
                f" stage_detail = 'Interrupted by server restart',"
                f" error_code = 'interrupted_by_restart',"
                f" error_message = 'Server restarted during diagram analysis. Retry available.',"
                f" updated_at = ? WHERE status IN ({placeholders})",
                (now_iso(), *active),
            )
            return int(cursor.rowcount)

    def diagram_queue_counts(self) -> tuple[int, int]:
        running = (
            "rendering_page",
            "detecting_diagram",
            "extracting_labels",
            "running_local_vision",
            "building_relationships",
            "validating_results",
        )
        placeholders = ",".join("?" for _ in running)
        with self.db.connect() as conn:
            (queued,) = conn.execute(
                "SELECT COUNT(*) FROM diagram_jobs WHERE status = 'queued'"
            ).fetchone()
            (active,) = conn.execute(
                f"SELECT COUNT(*) FROM diagram_jobs WHERE status IN ({placeholders})",  # noqa: S608
                running,
            ).fetchone()
        return int(queued), int(active)

    def last_diagram_success_at(self) -> str | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT MAX(created_at) AS latest FROM diagram_analysis_cache"
                " WHERE status IN ('complete', 'partial')"
            ).fetchone()
            if row and row["latest"]:
                return str(row["latest"])
            row2 = conn.execute(
                "SELECT MAX(updated_at) AS latest FROM diagram_jobs"
                " WHERE status IN ('complete', 'partial')"
            ).fetchone()
            return str(row2["latest"]) if row2 and row2["latest"] else None
