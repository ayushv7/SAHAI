"""The document as it looks: page images with sentence and diagram hover regions."""

from pathlib import Path

from fastapi.testclient import TestClient

from saha_server.app import create_student_app, create_teacher_app
from saha_server.config import REPO_ROOT
from tests.conftest import log_in_teacher, make_settings

OHMS = REPO_ROOT / "fixtures" / "chapter" / "ohms-law.pdf"


def test_pages_have_sentence_and_diagram_regions(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    with (
        TestClient(create_student_app(settings)) as student,
        TestClient(create_teacher_app(settings)) as raw,
    ):
        teacher = log_in_teacher(raw)
        cid = teacher.post(
            "/api/teacher/chapters",
            data={"subject": "Science", "title": "Ohm's law"},
            files={"pdf": ("ohms-law.pdf", OHMS.read_bytes(), "application/pdf")},
        ).json()["id"]
        pages = student.get(f"/api/chapters/{cid}/pages").json()
        regions = [r for p in pages for r in p["regions"]]
        sentences = {r["text"] for r in regions if r["kind"] == "sentence"}
        assert any("Resistor R1 limits" in s and s.endswith(".") for s in sentences)
        assert all(0 <= r["x0"] <= r["x1"] <= 1 and 0 <= r["y0"] <= r["y1"] <= 1 for r in regions)
        diagram = next(r["text"] for r in regions if r["kind"] == "diagram")
        assert "Battery" in diagram
        assert "Connections:" in diagram
        assert "Not verified" in diagram  # the ammeter links
        image = student.get(f"/api/chapters/{cid}/pages/{pages[0]['number']}.png")
        assert image.headers["content-type"] == "image/png"
        assert image.content.startswith(b"\x89PNG")
        assert student.get(f"/api/chapters/{cid}/pages/99.png").status_code == 404
        assert TestClient(student.app).get(f"/api/chapters/{cid}/pages").status_code == 200
