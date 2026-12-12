import json
import sqlite3
import uuid
from pathlib import Path

from fastapi.testclient import TestClient

from saha_server.config import REPO_ROOT
from saha_server.pdf import extract_pages
from tests.conftest import CHAPTER_PDF, upload_chapter
from tests.test_fixtures import content_terms

QUIZ = REPO_ROOT / "fixtures/quiz/electric-circuits.json"


def attempt(chapter_id: int, question_id: str, chosen: int, correct: bool = True) -> dict:
    return {
        "id": str(uuid.uuid4()),
        "chapter_id": chapter_id,
        "question_id": question_id,
        "chosen_index": chosen,
        "correct": correct,
        "answered_at": "2026-12-11T09:00:00+00:00",
    }


def test_quiz_fixture_is_grounded_and_well_formed() -> None:
    quiz = json.loads(QUIZ.read_text())
    pages = dict(enumerate(extract_pages(CHAPTER_PDF.read_bytes()), start=1))
    assert len(quiz["questions"]) == 10
    assert len({q["id"] for q in quiz["questions"]}) == 10
    for q in quiz["questions"]:
        assert 0 <= q["answer_index"] < len(q["options"]) == 4
        page_terms = content_terms(pages[q["page"]])
        unsupported = content_terms(q["explanation"]) - page_terms
        assert not unsupported, f"{q['id']} explanation not on page {q['page']}: {unsupported}"


def test_quiz_is_served_for_the_sample_chapter(student: TestClient, teacher: TestClient) -> None:
    chapter = upload_chapter(teacher, notes=False)
    quiz = student.get(f"/api/chapters/{chapter['id']}/quiz").json()
    assert [q["topic"] for q in quiz["questions"]].count("Ohm's law") == 2
    assert student.get("/api/chapters/99/quiz").status_code == 404


def test_attempt_sync_is_idempotent_and_remarks_answers(
    student: TestClient, teacher: TestClient
) -> None:
    chapter = upload_chapter(teacher, notes=False)
    right = attempt(
        chapter["id"], "ohm-equation", 0, correct=False
    )  # device says wrong; it is right
    wrong = attempt(chapter["id"], "pd-unit", 0, correct=True)  # device says right; it is wrong
    unknown = attempt(chapter["id"], "no-such-question", 0)

    body = student.post("/api/quiz-attempts", json=[right, wrong, unknown]).json()
    assert body["accepted"] == [right["id"], wrong["id"]]
    assert body["rejected"] == [{"id": unknown["id"], "reason": "Unknown chapter or question."}]

    # A retry after a dropped connection stores nothing twice.
    again = student.post("/api/quiz-attempts", json=[right, wrong]).json()
    assert again["accepted"] == [right["id"], wrong["id"]]
    settings = student.app.state.settings
    with sqlite3.connect(settings.database_path) as conn:
        rows = conn.execute("SELECT question_id, correct FROM quiz_attempts ORDER BY question_id")
        assert rows.fetchall() == [("ohm-equation", 1), ("pd-unit", 0)]


def test_attempts_for_unknown_chapters_are_rejected(student: TestClient) -> None:
    body = student.post("/api/quiz-attempts", json=[attempt(42, "pd-unit", 2)]).json()
    assert body["accepted"] == []
    assert len(body["rejected"]) == 1


def test_dynamic_ulr_mcq_generation_and_server_remarking(
    student: TestClient, teacher: TestClient
) -> None:
    from fpdf import FPDF
    from fpdf.enums import XPos, YPos

    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(pdf.epw, 10, "1.1 Electric Force", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_font("Helvetica", "", 11)
    pdf.multi_cell(
        pdf.epw,
        7,
        "Work done is the product of force and displacement in a body.",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.cell(pdf.epw, 8, "W = F * d", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    uploaded = teacher.post(
        "/api/teacher/chapters",
        data={"subject": "Physics", "title": "Work and Energy"},
        files={"pdf": ("work.pdf", bytes(pdf.output()), "application/pdf")},
    )
    assert uploaded.status_code == 201
    cid = uploaded.json()["id"]

    # Generated questions do not reach students until a teacher approves them.
    waiting = student.get(f"/api/chapters/{cid}/quiz").json()
    assert waiting["questions"] == []
    drafts = teacher.get(f"/api/teacher/chapters/{cid}/quiz").json()["questions"]
    assert len(drafts) >= 1
    approved = teacher.put(
        f"/api/teacher/chapters/{cid}/quiz", json={"questions": drafts, "verified": True}
    )
    assert approved.status_code == 200, approved.text
    quiz = student.get(f"/api/chapters/{cid}/quiz").json()["questions"]
    assert len(quiz) >= 1
    first = quiz[0]
    assert first["origin"] == "generated-ulr"
    assert len(first["options"]) == 4
    assert first["page"] == 1

    # Sync attempts for generated ULR quiz: server re-marks using deterministic generated key.
    right = attempt(cid, first["id"], first["answer_index"], correct=False)
    synced = student.post("/api/quiz-attempts", json=[right]).json()
    assert synced["accepted"] == [right["id"]]

    insights = teacher.get(f"/api/teacher/insights/{cid}").json()
    assert insights["answers"] == 1
    assert insights["topics"][0]["correct"] == 1


def test_teacher_persistent_quiz_and_prod_skips_unverified_fixtures(
    tmp_path: Path,
) -> None:
    import http.server
    import threading
    from typing import Any

    from saha_server.app import create_student_app, create_teacher_app
    from saha_server.config import Settings
    from tests.conftest import log_in_teacher

    # Mock Ollama endpoint serving 1 valid grounded MCQ + 1 hallucinated ungrounded MCQ.
    class _Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:  # noqa: ARG002
            return

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            self.rfile.read(length)
            payload: dict[str, Any] = {
                "message": {
                    "content": json.dumps(
                        {
                            "questions": [
                                {
                                    "topic": "Ohm's law",
                                    "page": 2,
                                    "prompt": "What does Ohm's law equate V to?",
                                    "options": ["IR", "I/R", "I+R", "R-I"],
                                    "answer_index": 0,
                                    "explanation": (
                                        "V = IR states potential difference is"
                                        " current times resistance."
                                    ),
                                    "hint": "Check the formula on page 2.",
                                },
                                {
                                    "topic": "Hallucination",
                                    "page": 2,
                                    "prompt": "Who discovered superconductors on Mars?",
                                    "options": ["Alice", "Bob", "Carol", "Dave"],
                                    "answer_index": 1,
                                    "explanation": ("Mars astronauts mined crystals in 2099."),
                                },
                            ]
                        }
                    )
                }
            }
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        prod = Settings(
            app_env="production",
            speech="whisper",
            tutor="ollama",
            ollama_base_url=f"http://127.0.0.1:{server.server_port}",
            diagram="ocr",
            ocr_enabled=True,
            data_dir=tmp_path / "prod",
            _env_file=None,
        )
        with (
            TestClient(create_student_app(prod)) as student,
            TestClient(create_teacher_app(prod)) as raw_t,
        ):
            teacher = log_in_teacher(raw_t)
            chapter = upload_chapter(teacher, notes=False)
            cid = chapter["id"]

            # In production before approval, unverified fixture packs are not substituted blindly.
            before = student.get(f"/api/chapters/{cid}/quiz").json()
            assert all(q["origin"] != "verified-fixture" for q in before["questions"])

            # Teacher generates local-LLM quiz -> ungrounded Mars hallucination rejected!
            gen = teacher.post(f"/api/teacher/chapters/{cid}/quiz/generate")
            assert gen.status_code == 200
            gen_body = gen.json()
            assert gen_body["verified"] is False
            assert len(gen_body["questions"]) == 1
            assert gen_body["questions"][0]["prompt"] == "What does Ohm's law equate V to?"

            # Teacher edits & verifies -> persisted and visible cleanly to students.
            edited_q = {**gen_body["questions"][0], "hint": "Verified teacher hint."}
            saved = teacher.put(
                f"/api/teacher/chapters/{cid}/quiz",
                json={"questions": [edited_q], "verified": True},
            )
            assert saved.status_code == 200
            assert saved.json()["verified"] is True

            student_quiz = student.get(f"/api/chapters/{cid}/quiz").json()
            assert student_quiz["verified"] is True
            assert student_quiz["source_label"] == "Teacher-verified quiz"
            assert student_quiz["questions"][0]["hint"] == "Verified teacher hint."
    finally:
        server.shutdown()
        server.server_close()


def test_student_documents_and_dev_drafts_get_labelled_generated_questions(
    tmp_path: Path,
) -> None:
    from saha_server.app import create_student_app, create_teacher_app
    from tests.conftest import log_in_teacher, make_settings, upload_chapter
    from tests.test_student_documents import _upload

    settings = make_settings(tmp_path).model_copy(update={"quiz_auto_approve_ulr": True})
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw,
    ):
        teacher = log_in_teacher(raw)
        text = b"Work done is the product of force and displacement. W = F * d."
        doc = _upload(student, "mine.txt", text)
        own = student.get(f"/api/chapters/{doc['chapter_id']}/quiz").json()
        assert own["source_label"] == "AI-generated practice — check with your teacher"
        cid = upload_chapter(teacher, notes=False)["id"]
        served = student.get(f"/api/chapters/{cid}/quiz").json()
        assert served["source_label"] in {"Verified sample quiz", "Draft — not teacher-checked"}
