"""Students' own documents (Spec2 §0.2): ownership, validation, DOCX, translation, deletion."""

import io
import shutil
import time
import zipfile
from pathlib import Path

import pymupdf
import pytest
from fastapi.testclient import TestClient

from saha_server.app import create_student_app, create_teacher_app
from saha_server.providers.translation import detect_language, kept_tokens_missing
from tests.conftest import CHAPTER_PDF, log_in_teacher, make_settings

HINDI = "ओम का नियम: V = IR. यदि प्रतिरोध 4 Ω है और धारा 2 A है, तो वोल्टेज 8 V होगा।"


def _wait(client: TestClient, job: dict) -> dict:
    for _ in range(200):
        status = client.get(f"/api/student/documents/jobs/{job['job_id']}").json()
        if status["status"] in {"done", "error"}:
            return status
        time.sleep(0.05)
    raise AssertionError("upload job did not finish")


def _upload(client: TestClient, name: str, data: bytes, **form: str) -> dict:
    res = client.post("/api/student/documents", files={"file": (name, data)}, data=form)
    assert res.status_code == 202, res.text
    return _wait(client, res.json())


def _docx(*paragraphs: str) -> bytes:
    ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    body = "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in paragraphs)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr(
            "word/document.xml", f'<w:document xmlns:w="{ns}"><w:body>{body}</w:body></w:document>'
        )
    return buffer.getvalue()


def test_language_detection_and_number_check() -> None:
    assert detect_language(HINDI) == "Hindi"
    assert detect_language("Current flows in a closed loop.") is None
    assert kept_tokens_missing(HINDI, "Ohm's law: V = IR. With 4 Ω and 2 A, voltage is 8 V.") == []
    assert kept_tokens_missing(HINDI, "Ohm's law: V = IR. With 4 Ω and 2 A, voltage is V.") == ["8"]
    # Devanagari digits count as the same number.
    assert kept_tokens_missing("प्रतिरोध ४ ओम", "resistance 4 ohm") == []


def test_documents_are_private_to_the_uploading_device(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw_teacher,
    ):
        teacher = log_in_teacher(raw_teacher)
        done = _upload(student, "my-notes.pdf", CHAPTER_PDF.read_bytes())
        assert done["status"] == "done", done
        doc_id = done["chapter_id"]
        file_id = done["chapter"]["files"][0]["id"]
        assert student.cookies.get("saha_device")
        assert [d["id"] for d in student.get("/api/student/documents").json()] == [doc_id]
        assert student.get(f"/api/chapters/{doc_id}").status_code == 200
        assert student.get(f"/files/{file_id}").status_code == 200
        ask = student.post(f"/api/chapters/{doc_id}/tutor/ask", json={"question": "Ohm's law?"})
        assert ask.status_code == 200
        assert {p["chunk_id"] for p in ask.json()["retrieval"]["used"]} <= {
            c["id"] for c in done["chapter"]["chunks"]
        }

        # Another device, the class list and the teacher console never see it.
        other = TestClient(student.app)
        assert other.get("/api/student/documents").json() == []
        for path in [
            f"/api/chapters/{doc_id}",
            f"/api/chapters/{doc_id}/tutor",
            f"/api/chapters/{doc_id}/quiz",
            f"/files/{file_id}",
            f"/api/student/documents/{doc_id}",
            f"/api/student/documents/jobs/{done['job_id']}",
        ]:
            assert other.get(path).status_code == 404, path
        assert other.delete(f"/api/student/documents/{doc_id}").status_code == 404
        assert doc_id not in {c["id"] for c in student.get("/api/chapters").json()}
        assert teacher.get(f"/api/chapters/{doc_id}").status_code == 404
        start = teacher.post("/api/teacher/sessions", json={"chapter_id": doc_id})
        assert start.status_code == 404
        assert teacher.get("/api/teacher/overview").json()["chapters"] == 0

        # The owner deletes it; files go too.
        assert student.delete(f"/api/student/documents/{doc_id}").status_code == 200
        assert student.get("/api/student/documents").json() == []
        assert not any((settings.files_dir).iterdir())


def test_upload_validation_docx_rate_limit_and_teacher_bulk_delete(tmp_path: Path) -> None:
    settings = make_settings(tmp_path).model_copy(update={"student_upload_rate_per_hour": 5})
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw_teacher,
    ):
        teacher = log_in_teacher(raw_teacher)
        fake = student.post(
            "/api/student/documents", files={"file": ("x.pdf", b"not a pdf at all")}
        )
        assert fake.status_code == 422
        assert "signature" in fake.json()["detail"]
        exe = student.post("/api/student/documents", files={"file": ("x.exe", b"MZ")})
        assert exe.status_code == 422
        missing_pack = student.post(
            "/api/student/documents",
            files={"file": ("a.txt", b"hello")},
            data={"language": "zzz"},
        )
        assert missing_pack.status_code == 422
        assert "dnf install tesseract-langpack-zzz" in missing_pack.json()["detail"]

        done = _upload(student, "lesson.docx", _docx("Current flows in a closed loop.", "V = IR"))
        assert done["status"] == "done", done
        assert "closed loop" in done["chapter"]["chunks"][0]["text"]
        bad = student.post("/api/student/documents", files={"file": ("b.docx", b"PK\x03\x04junk")})
        assert bad.status_code == 422

        limited = student.post("/api/student/documents", files={"file": ("c.txt", b"hi there")})
        assert limited.status_code == 429

        assert teacher.get("/api/teacher/student-documents").json() == {"count": 1}
        assert teacher.delete("/api/teacher/student-documents").json() == {"deleted": 1}
        assert student.get("/api/student/documents").json() == []


class FakeTranslator:
    name = "Fake"

    def __init__(self, drop_number: bool) -> None:
        self.drop_number = drop_number

    async def translate(self, text: str, language: str) -> str:
        assert language == "Hindi"
        assert text == HINDI
        return "Ohm's law: V = IR. If resistance is 4 Ω and current is 2 A, voltage is" + (
            " V." if self.drop_number else " 8 V."
        )


@pytest.mark.parametrize("drop_number", [False, True])
def test_non_english_text_is_translated_and_the_original_kept(
    tmp_path: Path, drop_number: bool
) -> None:
    settings = make_settings(tmp_path)
    with TestClient(create_student_app(settings)) as student:
        student.app.state.translator = FakeTranslator(drop_number)
        done = _upload(student, "hindi.txt", HINDI.encode())
        chunk = done["chapter"]["chunks"][0]
        assert chunk["text"].startswith("Ohm's law")
        assert chunk["original"] == HINDI
        assert chunk["original_lang"] == "Hindi"
        assert chunk["needs_review"] is drop_number
        assert "Translated 1 passage" in done["message"]


def test_translation_failure_keeps_the_original(tmp_path: Path) -> None:
    settings = make_settings(tmp_path).model_copy(
        update={"translation": "ollama", "ollama_base_url": "http://127.0.0.1:9"}
    )
    with TestClient(create_student_app(settings)) as student:
        done = _upload(student, "hindi.txt", HINDI.encode())
        assert done["status"] == "done"
        assert done["chapter"]["chunks"][0]["text"] == HINDI
        assert "translation failed" in done["message"]


@pytest.mark.skipif(shutil.which("tesseract") is None, reason="Tesseract is not installed")
def test_photo_of_a_page_is_read_by_ocr(tmp_path: Path) -> None:
    doc = pymupdf.open()
    page = doc.new_page(width=600, height=200)
    page.insert_text((30, 100), "Resistance opposes current in a circuit.", fontsize=24)
    png = page.get_pixmap(dpi=150).tobytes("png")
    with TestClient(create_student_app(make_settings(tmp_path))) as student:
        done = _upload(student, "page.png", png, language="eng")
        assert done["status"] == "done", done
        assert done["ocr_pages"] == 1
        assert "Resistance" in " ".join(c["text"] for c in done["chapter"]["chunks"])


def test_teacher_reviews_and_corrects_flagged_text(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw,
    ):
        teacher = log_in_teacher(raw)
        cid = teacher.post(
            "/api/teacher/chapters",
            data={"subject": "Science", "title": "Circuits"},
            files={"pdf": ("c.pdf", CHAPTER_PDF.read_bytes(), "application/pdf")},
        ).json()["id"]
        repo = teacher.app.state.repo
        chunk = student.get(f"/api/chapters/{cid}").json()["chunks"][0]
        repo.set_chunk_translation(
            chunk["id"],
            "Lost a number.",
            "मूल 8",
            "Hindi",
            needs_review=True,
            translated_by="Local model",
        )
        flagged = teacher.get(f"/api/teacher/chapters/{cid}/review").json()
        assert [c["id"] for c in flagged] == [chunk["id"]]
        fixed = teacher.put(
            f"/api/teacher/chapters/{cid}/chunks/{chunk['id']}",
            json={"text": "The voltage is 8 V."},
        )
        assert fixed.json()["needs_review"] is False
        assert teacher.get(f"/api/teacher/chapters/{cid}/review").json() == []
        assert (
            student.get(f"/api/chapters/{cid}").json()["chunks"][0]["text"] == "The voltage is 8 V."
        )
        assert student.put(
            f"/api/teacher/chapters/{cid}/chunks/{chunk['id']}", json={"text": "x"}
        ).status_code in {404, 405}
