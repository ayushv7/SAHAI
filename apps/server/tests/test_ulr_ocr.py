from __future__ import annotations

import shutil
import subprocess
import time
from io import BytesIO
from pathlib import Path
from typing import Any

import pymupdf
import pytest
from fastapi.testclient import TestClient
from fpdf import FPDF
from fpdf.enums import XPos, YPos
from PIL import Image, ImageDraw
from pypdf import PdfWriter

from saha_server import ulr_extractor
from saha_server.chunking import chunk_pages
from saha_server.config import Settings
from saha_server.db import Database
from saha_server.repository import Repository
from saha_server.ulr_extractor import extract_chapter_ulr

REPO_ROOT = Path(__file__).resolve().parents[3]
DEMO_TEXTBOOK_PNG = REPO_ROOT / "dem" / "textbook.png"


def _render_text_image_png(lines: list[str], *, size: tuple[int, int] = (1100, 750)) -> bytes:
    """Create a high-contrast synthetic textbook scan PNG."""
    image = Image.new("RGB", size, "white")
    draw = ImageDraw.Draw(image)
    y = 60
    for line in lines:
        draw.text((60, y), line, fill="black")
        y += 42
    buf = BytesIO()
    image.save(buf, format="PNG")
    return buf.getvalue()


def _wrap_images_in_pdf(images: list[bytes]) -> bytes:
    doc = pymupdf.open()
    try:
        for img_bytes in images:
            page = doc.new_page(width=595, height=842)
            page.insert_image(pymupdf.Rect(36, 36, 559, 440), stream=img_bytes)
        return bytes(doc.tobytes())
    finally:
        doc.close()


def _make_ncert_style_pdf() -> bytes:
    """Build a multi-page selectable PDF covering headings, tables, equations, figs, and Qs."""
    pdf = FPDF()
    pdf.set_auto_page_break(auto=False)

    # Page 1: chapter heading, objectives, paragraph, equation, list.
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 18)
    pdf.cell(pdf.epw, 12, "CHAPTER 12 ELECTRICITY", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_font("Helvetica", "B", 14)
    pdf.cell(pdf.epw, 10, "Learning Objectives", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_font("Helvetica", "", 11)
    pdf.multi_cell(
        pdf.epw,
        7,
        "Students will be able to define electric current and Ohm's law.",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.ln(2)
    pdf.set_font("Helvetica", "B", 14)
    pdf.cell(pdf.epw, 10, "12.1 Electric Current and Circuit", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_font("Helvetica", "", 11)
    pdf.multi_cell(
        pdf.epw,
        7,
        "Electric current is expressed by the amount of charge flowing through an area"
        " in unit time.",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.ln(2)
    pdf.cell(pdf.epw, 8, "I = Q / t", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.cell(pdf.epw, 8, "V = I * R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.ln(2)
    pdf.cell(
        pdf.epw,
        7,
        "- Copper wire carries current between the battery and bulb.",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.cell(
        pdf.epw,
        7,
        "- Switch closes the circuit path safely.",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )

    # Page 2: table, figure caption, exercises/questions.
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 14)
    pdf.cell(pdf.epw, 10, "12.2 Symbols and Measurements", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_font("Helvetica", "", 11)
    with pdf.table() as table:
        row = table.row()
        row.cell("Component")
        row.cell("Unit")
        row2 = table.row()
        row2.cell("Current")
        row2.cell("Ampere (A)")
        row3 = table.row()
        row3.cell("Resistance")
        row3.cell("Ohm")
    pdf.ln(4)
    pdf.cell(
        pdf.epw,
        8,
        "Fig. 12.1: Simple circuit showing battery, switch, and bulb connected in series.",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.ln(4)
    pdf.set_font("Helvetica", "B", 14)
    pdf.cell(pdf.epw, 10, "Exercises", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_font("Helvetica", "", 11)
    pdf.multi_cell(
        pdf.epw,
        7,
        "1. What does an electric circuit mean?",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.multi_cell(
        pdf.epw,
        7,
        "2. Calculate the current when 10 C of charge flows in 2 s?",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    return bytes(pdf.output())


def _make_mixed_pdf() -> bytes:
    """Page 1: selectable NCERT text, Page 2: scanned image only, Page 3: genuinely empty page."""
    img_png = _render_text_image_png(
        [
            "SECTION 2 SCANNED EXPERIMENT",
            "Ohm found that V = I * R at constant temperature.",
            "Why does resistance increase with wire length?",
        ]
    )
    doc = pymupdf.open()
    try:
        p1 = doc.new_page(width=595, height=842)
        p1.insert_text(
            (72, 90),
            "1.1 Selectable Textbook Introduction\n"
            "Electric charge flows through closed conductors when a cell applies"
            " potential difference.",
            fontsize=12,
        )
        p2 = doc.new_page(width=595, height=842)
        p2.insert_image(pymupdf.Rect(36, 60, 559, 480), stream=img_png)
        doc.new_page(width=595, height=842)  # Page 3: blank empty page.
        return bytes(doc.tobytes())
    finally:
        doc.close()


def _fake_tsv(lines: list[tuple[int, int, str, float]]) -> str:
    header = (
        "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\t"
        "left\ttop\twidth\theight\tconf\ttext"
    )
    rows = [header]
    for line_idx, (block, par, text, conf) in enumerate(lines, start=1):
        for word_idx, word in enumerate(text.split(), start=1):
            left = 40 + (word_idx - 1) * 90
            top = 40 + (line_idx - 1) * 45
            rows.append(
                f"5\t1\t{block}\t{par}\t{line_idx}\t{word_idx}\t{left}\t{top}\t75\t24\t{conf:.1f}\t{word}"
            )
    return "\n".join(rows) + "\n"


def test_normal_selectable_ncert_pdf_extracts_ulr_without_ocr(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    def fail_subprocess(*_args: object, **_kwargs: object) -> object:
        raise AssertionError("OCR should not run on selectable-text PDFs")

    monkeypatch.setattr(subprocess, "run", fail_subprocess)
    settings = Settings(data_dir=tmp_path / "data")
    pdf_bytes = _make_ncert_style_pdf()

    extracted = extract_chapter_ulr(
        pdf_bytes,
        subject="Science",
        title="Electricity",
        original_filename="electricity.pdf",
        settings=settings,
    )
    ulr = extracted.ulr
    summary = ulr.summary()

    assert ulr.original_file_preserved is True
    assert summary.total_pages == 2
    assert summary.ocr_pages == 0
    assert summary.empty_pages == 0
    assert [p.method for p in ulr.pages] == ["pymupdf-text", "pymupdf-text"]

    # Source vs derived provenance distinction.
    assert any(b.kind == "heading" and b.provenance.page == 1 for b in ulr.text_blocks)
    assert any(b.kind == "list_item" and b.provenance.page == 1 for b in ulr.text_blocks)
    assert all(b.provenance.origin == "source" for b in ulr.text_blocks)
    assert len(ulr.sections) >= 2
    assert all(sec.provenance.origin == "derived" for sec in ulr.sections)
    assert any("define electric current" in lo.text.lower() for lo in ulr.learning_objectives)

    # Equations, tables, figures, relationships, and questions.
    eq_texts = {eq.raw_text for eq in ulr.equations}
    assert "I = Q / t" in eq_texts
    assert "V = I * R" in eq_texts
    assert any(eq.provenance.uncertain for eq in ulr.equations)
    assert len(ulr.tables) == 1
    assert ulr.tables[0].headers == ["Component", "Unit"]
    assert ["Current", "Ampere (A)"] in ulr.tables[0].rows
    assert len(ulr.figures) == 1
    assert ulr.figures[0].reference_label == "Fig. 12.1"
    assert ulr.figures[0].provenance.uncertain is True
    assert any(c.label == "battery" for c in ulr.diagram_components)
    assert all(
        rel.provenance.origin == "derived" and rel.provenance.uncertain for rel in ulr.relationships
    )
    assert len(ulr.questions) >= 2
    assert all(q.provenance.page == 2 for q in ulr.questions)

    # Page boundaries stay intact when chunked.
    chunks = chunk_pages(extracted.pages)
    assert {c.page for c in chunks} == {1, 2}
    assert all(len(c.text.split()) <= 80 for c in chunks)


@pytest.mark.skipif(shutil.which("tesseract") is None, reason="Tesseract binary not installed")
def test_real_scanned_pdf_and_mixed_pdf_with_tesseract_and_cache(tmp_path: Path) -> None:
    db = Database(tmp_path / "data" / "saha.sqlite3")
    db.initialize()
    repo = Repository(db)
    settings = Settings(data_dir=tmp_path / "data")

    # 1) Real scanned image from dem/textbook.png wrapped into a PDF.
    scanned_bytes = _wrap_images_in_pdf([DEMO_TEXTBOOK_PNG.read_bytes()])
    first = extract_chapter_ulr(
        scanned_bytes,
        subject="Science",
        title="Scanned Textbook",
        original_filename="scanned.pdf",
        settings=settings,
        repo=repo,
    )
    assert first.ulr.pages[0].ocr_applied is True
    assert first.ulr.pages[0].ocr_cached is False
    assert first.ulr.pages[0].method == "tesseract-ocr"
    assert first.ulr.pages[0].confidence > 0.5
    assert "DEDUCTION" in first.pages[0].upper() or "SCIENCE" in first.pages[0].upper()

    # 2) Same scanned PDF extracted again hits SQLite page_ocr_cache.
    calls = 0

    def fail_if_called(*_args: object) -> str:
        nonlocal calls
        calls += 1
        return ""

    second = extract_chapter_ulr(
        scanned_bytes,
        subject="Science",
        title="Scanned Textbook",
        original_filename="scanned.pdf",
        settings=settings,
        repo=repo,
        ocr_runner=fail_if_called,
    )
    assert calls == 0
    assert second.ulr.pages[0].ocr_applied is True
    assert second.ulr.pages[0].ocr_cached is True
    assert second.pages[0] == first.pages[0]

    # 3) Mixed PDF: page 1 selectable, page 2 scanned OCR, page 3 empty.
    mixed_calls = 0
    original_runner = ulr_extractor._run_tesseract_tsv

    def counting_runner(png: bytes, lang: str, dpi: int, timeout: float) -> str:
        nonlocal mixed_calls
        mixed_calls += 1
        return original_runner(png, lang, dpi, timeout)

    mixed = extract_chapter_ulr(
        _make_mixed_pdf(),
        subject="Physics",
        title="Mixed Chapter",
        original_filename="mixed.pdf",
        settings=settings,
        repo=repo,
        ocr_runner=counting_runner,
    )
    assert mixed_calls == 1
    assert mixed.ulr.pages[0].method == "pymupdf-text"
    assert mixed.ulr.pages[0].ocr_applied is False
    assert mixed.ulr.pages[1].method == "tesseract-ocr"
    assert mixed.ulr.pages[1].ocr_applied is True
    assert mixed.ulr.pages[2].method == "empty"
    assert mixed.ulr.pages[2].uncertain is True
    assert mixed.ulr.summary().ocr_pages == 1
    assert mixed.ulr.summary().empty_pages == 1


def test_hindi_ocr_and_low_confidence_uncertainty(tmp_path: Path) -> None:
    db = Database(tmp_path / "data" / "saha.sqlite3")
    db.initialize()
    repo = Repository(db)
    settings = Settings(data_dir=tmp_path / "data", ocr_uncertain_confidence=0.7)

    scanned_bytes = _wrap_images_in_pdf([_render_text_image_png(["Hindi placeholder scan"])])

    def fake_hindi_runner(_png: bytes, lang: str, _dpi: int, _timeout: float) -> str:
        assert lang == "hin"
        return _fake_tsv(
            [
                (1, 1, "अध्याय 1 विद्युत", 58.0),
                (1, 2, "विद्युत धारा क्या है?", 54.0),
            ]
        )

    result = extract_chapter_ulr(
        scanned_bytes,
        subject="Science",
        title="Vidyut",
        original_filename="vidyut-hin.pdf",
        settings=settings,
        repo=repo,
        ocr_language="hin",
        ocr_runner=fake_hindi_runner,
    )
    assert result.ulr.ocr_language == "hin"
    assert result.ulr.pages[0].uncertain is True
    assert "Low OCR confidence" in (result.ulr.pages[0].uncertainty_reason or "")
    assert any("विद्युत धारा" in q.prompt for q in result.ulr.questions)


def test_missing_tesseract_preserves_original_and_flags_warning(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(shutil, "which", lambda _name: None)
    settings = Settings(data_dir=tmp_path / "data")
    scanned_bytes = _wrap_images_in_pdf([_render_text_image_png(["Scanned diagram page"])])

    result = extract_chapter_ulr(
        scanned_bytes,
        subject="Science",
        title="Offline No Tesseract",
        original_filename="scan.pdf",
        settings=settings,
    )
    assert result.ulr.pages[0].uncertain is True
    assert result.ulr.pages[0].method == "pymupdf-image"
    assert any("Tesseract OCR" in w for w in result.ulr.warnings)


def test_invalid_encrypted_and_bad_ocr_language_rejected(teacher: TestClient) -> None:
    # Bad OCR language code rejected cleanly.
    pdf_bytes = _make_ncert_style_pdf()
    bad_lang = teacher.post(
        "/api/teacher/chapters",
        data={"subject": "Science", "title": "Bad Lang", "ocr_language": "eng;rm"},
        files={"pdf": ("ch.pdf", pdf_bytes, "application/pdf")},
    )
    assert bad_lang.status_code == 422

    # Password-protected / encrypted PDF rejected cleanly.
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.encrypt("secret")
    enc_buf = BytesIO()
    writer.write(enc_buf)
    enc_resp = teacher.post(
        "/api/teacher/chapters",
        data={"subject": "Science", "title": "Locked"},
        files={"pdf": ("locked.pdf", enc_buf.getvalue(), "application/pdf")},
    )
    assert enc_resp.status_code == 422
    assert "password-protected" in enc_resp.json()["detail"].lower()


@pytest.mark.skipif(shutil.which("tesseract") is None, reason="Tesseract binary not installed")
def test_async_upload_progress_ulr_endpoint_and_citation_end_to_end(
    student: TestClient, teacher: TestClient
) -> None:
    scanned_bytes = _wrap_images_in_pdf([DEMO_TEXTBOOK_PNG.read_bytes()])
    queued = teacher.post(
        "/api/teacher/chapters",
        data={
            "subject": "Literature",
            "title": "The Science of Deduction",
            "ocr_language": "eng",
            "background": "true",
        },
        files={"pdf": ("deduction-scan.pdf", scanned_bytes, "application/pdf")},
    )
    assert queued.status_code == 202
    job = queued.json()
    assert job["total_pages"] == 1

    # Poll until job completes.
    deadline = time.monotonic() + 15.0
    final_job: dict[str, Any] = job
    while final_job["status"] in {"queued", "processing"} and time.monotonic() < deadline:
        time.sleep(0.05)
        poll = teacher.get(f"/api/teacher/chapters/jobs/{job['job_id']}")
        assert poll.status_code == 200
        final_job = poll.json()

    assert final_job["status"] == "done"
    chapter = final_job["chapter"]
    assert chapter is not None
    assert chapter["ulr_summary"]["ocr_pages"] == 1

    # Full ULR JSON available on student API and original PDF preserved unchanged.
    ulr_resp = student.get(f"/api/chapters/{chapter['id']}/ulr")
    assert ulr_resp.status_code == 200
    ulr_body = ulr_resp.json()
    assert ulr_body["original_file_preserved"] is True
    assert ulr_body["pages"][0]["method"] == "tesseract-ocr"

    orig_download = student.get(chapter["files"][0]["url"])
    assert orig_download.status_code == 200
    assert orig_download.content == scanned_bytes

    # Retrieved passages and citations reference the OCR'd chunk on page 1.
    ask = student.post(
        f"/api/chapters/{chapter['id']}/tutor/ask",
        json={"question": "What does the science of deduction say?"},
    )
    assert ask.status_code == 200
    ask_body = ask.json()
    assert ask_body["retrieval"]["searched"] >= 1
    assert any(p["page"] == 1 for p in ask_body["retrieval"]["used"])


def test_fixture_ncert_pdf_and_legacy_ulr_fallback(
    student: TestClient, teacher: TestClient
) -> None:
    fixture_pdf = REPO_ROOT / "fixtures" / "chapter" / "electric-circuits.pdf"
    pdf_bytes = fixture_pdf.read_bytes()
    resp = teacher.post(
        "/api/teacher/chapters",
        data={"subject": "Science", "title": "Electric circuits"},
        files={"pdf": ("electric-circuits.pdf", pdf_bytes, "application/pdf")},
    )
    assert resp.status_code == 201
    chapter = resp.json()
    assert chapter["ulr_summary"]["total_pages"] == 3
    assert chapter["ulr_summary"]["ocr_pages"] == 0
    assert chapter["ulr_summary"]["original_file_preserved"] is True

    ulr = student.get(f"/api/chapters/{chapter['id']}/ulr").json()
    assert [p["page"] for p in ulr["pages"]] == [1, 2, 3]
    assert ulr["sections"]
    assert all(chunk["page"] in {1, 2, 3} for chunk in chapter["chunks"])


def test_upload_magic_byte_validation_and_chapter_delete(
    student: TestClient, teacher: TestClient
) -> None:
    # Spoofed PDF extension carrying HTML/script payload is rejected cleanly.
    fake_pdf = teacher.post(
        "/api/teacher/chapters",
        data={"subject": "Science", "title": "Spoofed"},
        files={"pdf": ("spoof.pdf", b"<html><script>alert(1)</script></html>", "application/pdf")},
    )
    assert fake_pdf.status_code == 422
    assert "signature" in fake_pdf.json()["detail"].lower()

    # Spoofed PNG image header is rejected cleanly.
    fake_png = teacher.post(
        "/api/teacher/chapters",
        data={"subject": "Science", "title": "Fake PNG"},
        files={"pdf": ("scan.png", b"NOTAPNGDATA", "image/png")},
    )
    assert fake_png.status_code == 422

    # Notes containing binary NUL bytes are rejected cleanly.
    valid_pdf = _make_ncert_style_pdf()
    binary_notes = teacher.post(
        "/api/teacher/chapters",
        data={"subject": "Science", "title": "Bad Notes"},
        files={
            "pdf": ("good.pdf", valid_pdf, "application/pdf"),
            "notes": ("bad.md", b"hello\x00world", "text/markdown"),
        },
    )
    assert binary_notes.status_code == 422

    # Valid upload stores files on disk, and DELETE removes chapter + unlinks files.
    created = teacher.post(
        "/api/teacher/chapters",
        data={"subject": "Science", "title": "Disposable", "educational_level": "Class 9"},
        files={"pdf": ("dispose.pdf", valid_pdf, "application/pdf")},
    )
    assert created.status_code == 201
    ch = created.json()
    assert student.get(f"/api/chapters/{ch['id']}/ulr").json()["educational_level"] == "Class 9"
    files_dir = student.app.state.settings.files_dir
    assert len(list(files_dir.iterdir())) == 1

    deleted = teacher.delete(f"/api/teacher/chapters/{ch['id']}")
    assert deleted.status_code == 200
    assert student.get(f"/api/chapters/{ch['id']}").status_code == 404
    assert list(files_dir.iterdir()) == []


@pytest.mark.skipif(shutil.which("tesseract") is None, reason="Tesseract binary not installed")
def test_textbook_page_png_upload_runs_ocr_and_preserves_image(
    student: TestClient, teacher: TestClient
) -> None:
    raw_png = DEMO_TEXTBOOK_PNG.read_bytes()
    uploaded = teacher.post(
        "/api/teacher/chapters",
        data={"subject": "English", "title": "Page Scan", "educational_level": "Class 10"},
        files={"pdf": ("page1.png", raw_png, "image/png")},
    )
    assert uploaded.status_code == 201, uploaded.text
    chapter = uploaded.json()
    assert chapter["ulr_summary"]["ocr_pages"] == 1
    assert any(chunk["page"] == 1 and chunk["text"] for chunk in chapter["chunks"])
    downloaded = student.get(chapter["files"][0]["url"])
    assert downloaded.status_code == 200
    assert downloaded.content == raw_png
