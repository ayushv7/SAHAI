"""Record → transcript → grounded notes (Spec2 §0.3)."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from saha_server.app import create_student_app, create_teacher_app
from saha_server.config import REPO_ROOT
from saha_server.notes import NotesUnavailableError, validate_notes
from saha_server.providers.speech import TranscribedSegment, WhisperSpeechProvider
from saha_server.schemas import TranscriptLine
from tests.conftest import log_in_teacher, make_settings, upload_chapter

WAV = REPO_ROOT / "fixtures" / "lecture" / "electric-circuits-synthetic.wav"
LINES = [
    TranscriptLine(seq=1, text="Current is the flow of electric charge.", offset_ms=0),
    TranscriptLine(seq=2, text="Ohm's law says V equals I times R.", offset_ms=4000),
    TranscriptLine(seq=3, text="For homework, read page twelve.", offset_ms=8000),
]


def notes_json(*points: tuple[str, str, list[int]]) -> str:
    return json.dumps(
        {
            "title": "Electric circuits",
            "sections": [
                {
                    "heading": "Main ideas",
                    "points": [
                        {"kind": kind, "text": text, "source_line_seqs": seqs}
                        for kind, text, seqs in points
                    ],
                }
            ],
        }
    )


GROUNDED = notes_json(
    ("definition", "Current is the flow of electric charge.", [1]),
    ("formula", "Ohm's law: V equals I times R.", [2]),
    ("action", "Homework: read page twelve.", [3]),
    ("key_point", "Batteries store chemical energy for years.", [1]),
)


def test_validator_keeps_grounded_points_and_drops_the_rest() -> None:
    notes, dropped = validate_notes(GROUNDED, LINES)
    assert [p.kind for p in notes.sections[0].points] == ["definition", "formula", "action"]
    assert dropped == 1
    with pytest.raises(NotesUnavailableError):
        validate_notes(notes_json(("key_point", "Magnets attract iron filings.", [9])), LINES)
    with pytest.raises(NotesUnavailableError):
        validate_notes("not json", LINES)


class FakeNotes:
    name = "Local model"
    model = "fake-model"

    def __init__(self, reply: str) -> None:
        self.reply = reply
        self.seen: list[TranscriptLine] = []

    async def draft(self, lines: list[TranscriptLine]) -> str:
        self.seen = lines
        return self.reply


class FakeWhisper(WhisperSpeechProvider):
    def __init__(self) -> None:
        super().__init__(model="fake")
        self.calls = 0

    def transcribe_chunk(self, audio_bytes: bytes) -> list[TranscribedSegment]:
        assert audio_bytes.startswith(b"RIFF")
        self.calls += 1
        return [
            TranscribedSegment(text=line.text, start_s=0.0, end_s=1.0)
            for line in LINES[self.calls - 1 : self.calls]
        ]


def test_teacher_class_notes_are_saved_and_visible_to_students(tmp_path: Path) -> None:
    # A slow scripted lecture keeps the class live while the test adds its own lines.
    settings = make_settings(tmp_path, pace=60.0)
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw_teacher,
    ):
        teacher = log_in_teacher(raw_teacher)
        chapter = upload_chapter(teacher)
        session = teacher.post("/api/teacher/sessions", json={"chapter_id": chapter["id"]}).json()
        assert teacher.post(f"/api/teacher/sessions/{session['id']}/notes").status_code == 409

        lines = [(line.text, line.offset_ms) for line in LINES]
        # The scripted lecture may already have written lines: cite the seqs these got.
        saved_lines = teacher.app.state.repo.append_lines(session["id"], lines)
        seq = [line.seq for line in saved_lines]
        fake = FakeNotes(
            notes_json(
                ("definition", "Current is the flow of electric charge.", [seq[0]]),
                ("formula", "Ohm's law: V equals I times R.", [seq[1]]),
                ("key_point", "Batteries store chemical energy for years.", [seq[0]]),
            )
        )
        teacher.app.state.notes = fake
        saved = teacher.post(f"/api/teacher/sessions/{session['id']}/notes")
        assert saved.status_code == 200, saved.text
        assert saved.json()["dropped_points"] == 1
        assert [line.text for line in fake.seen][-3:] == [line.text for line in LINES]

        shown = student.get(f"/api/chapters/{chapter['id']}/notes").json()
        assert shown[0]["notes"]["title"] == "Electric circuits"
        assert shown[0]["owner_kind"] == "teacher"


def test_student_recording_transcribes_without_storing_audio_and_stays_private(
    tmp_path: Path,
) -> None:
    settings = make_settings(tmp_path)
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw_teacher,
    ):
        teacher = log_in_teacher(raw_teacher)
        assert student.post("/api/student/recordings").status_code == 409  # no Whisper
        student.app.state.recording_speech = FakeWhisper()
        student.app.state.notes = FakeNotes(GROUNDED)
        assert student.get("/api/student/recordings/options").json() == {
            "allowed": True,
            "whisper": True,
            "notes": True,
        }

        rec = student.post("/api/student/recordings")
        assert rec.status_code == 201, rec.text
        rec_id = rec.json()["id"]
        for _ in LINES:
            res = student.post(
                f"/api/student/recordings/{rec_id}/audio",
                files={"audio": ("chunk.wav", WAV.read_bytes(), "audio/wav")},
            )
            assert res.status_code == 200, res.text
        texts = [c["text"] for c in student.get(f"/api/chapters/{rec_id}").json()["chunks"]]
        assert texts == [line.text for line in LINES]
        assert not settings.audio_dir.exists() or not any(settings.audio_dir.rglob("*"))

        notes = student.post(f"/api/student/recordings/{rec_id}/notes")
        assert notes.status_code == 200, notes.text
        assert notes.json()["owner_kind"] == "student"
        assert len(student.get(f"/api/chapters/{rec_id}/notes").json()) == 1

        other = TestClient(student.app)
        assert other.get(f"/api/chapters/{rec_id}/notes").status_code == 404
        assert other.post(f"/api/student/recordings/{rec_id}/notes").status_code == 404

        # The teacher turns recording off.
        off = teacher.put("/api/teacher/settings/student-recording", json={"allowed": False})
        assert off.json() == {"allowed": False}
        assert student.post("/api/student/recordings").status_code == 403
        refused = student.post(
            f"/api/student/recordings/{rec_id}/audio",
            files={"audio": ("chunk.wav", WAV.read_bytes(), "audio/wav")},
        )
        assert refused.status_code == 403
