import json
import urllib.error
from collections import defaultdict
from pathlib import Path

import pymupdf
from fastapi.testclient import TestClient

from saha_server.config import REPO_ROOT, Settings
from saha_server.pdf import extract_pages
from saha_server.providers.diagram import (
    OcrDiagramExtractor,
    analyze_diagram_image,
    create_diagram_extractor,
    cross_check_diagram_with_ocr,
)
from saha_server.schemas import Diagram, DiagramEdge, DiagramNode
from tests.conftest import CHAPTER_PDF, upload_chapter
from tests.test_fixtures import content_terms

DIAGRAMS = REPO_ROOT / "fixtures/diagrams/electric-circuits.json"
OHMS_DIAGRAM = REPO_ROOT / "fixtures/diagrams/ohms-law.json"
OHMS_PDF = REPO_ROOT / "fixtures/chapter/ohms-law.pdf"


def test_diagram_fixture_is_a_connected_grounded_graph() -> None:
    pages = dict(enumerate(extract_pages(CHAPTER_PDF.read_bytes()), start=1))
    (raw,) = json.loads(DIAGRAMS.read_text())["diagrams"]
    diagram = Diagram.model_validate(raw)
    ids = {n.id for n in diagram.nodes}
    assert len(ids) == len(diagram.nodes)

    adjacency: dict[str, set[str]] = defaultdict(set)
    for edge in diagram.edges:
        assert {edge.source, edge.target} <= ids, edge.id
        adjacency[edge.source].add(edge.target)
        adjacency[edge.target].add(edge.source)
    seen, stack = set(), [diagram.nodes[0].id]
    while stack:
        node = stack.pop()
        if node not in seen:
            seen.add(node)
            stack.extend(adjacency[node])
    assert seen == ids, "every part must be reachable from the cell"

    assert [n.id for n in diagram.nodes if not n.verified] == ["r2"]
    for node in diagram.nodes:
        unsupported = content_terms(node.detail) - content_terms(pages[node.page])
        assert not unsupported, f"{node.id} detail not on page {node.page}: {unsupported}"


def test_diagrams_are_served_for_the_sample_chapter(
    student: TestClient, teacher: TestClient
) -> None:
    chapter = upload_chapter(teacher, notes=False)
    body = student.get(f"/api/chapters/{chapter['id']}/diagrams").json()
    assert body["extractor"] == {"kind": "diagram", "name": "Pre-verified graph", "simulated": True}
    assert [d["id"] for d in body["diagrams"]] == ["parallel-circuit"]
    assert student.get("/api/chapters/99/diagrams").status_code == 404


def test_ohms_law_canonical_fixture_has_verified_r1_and_uncertain_ammeter(
    student: TestClient, teacher: TestClient
) -> None:
    pages = dict(enumerate(extract_pages(OHMS_PDF.read_bytes()), start=1))
    (raw,) = json.loads(OHMS_DIAGRAM.read_text())["diagrams"]
    diagram = Diagram.model_validate(raw)
    assert diagram.id == "ohms-law-circuit"
    by_id = {n.id: n for n in diagram.nodes}
    assert by_id["battery"].verified is True
    assert by_id["r1"].verified is True
    assert by_id["voltmeter"].verified is True
    assert by_id["ammeter"].verified is False
    for node in diagram.nodes:
        assert any(t in pages[node.page].lower() for t in content_terms(node.detail))

    resp = teacher.post(
        "/api/teacher/chapters",
        data={"subject": "Science", "title": "Ohm's Law"},
        files={"pdf": ("ohms-law.pdf", OHMS_PDF.read_bytes(), "application/pdf")},
    )
    assert resp.status_code == 201
    cid = resp.json()["id"]

    queue = teacher.get("/api/teacher/diagrams/review").json()
    item_ids = {(q["item_kind"], q["node_id"]) for q in queue if q["chapter_id"] == cid}
    assert ("node", "ammeter") in item_ids
    assert ("edge", "e3") in item_ids

    # Teacher verifies the unverified ammeter node and edge e3.
    v_node = teacher.post(
        f"/api/teacher/diagrams/{cid}/ohms-law-circuit/ammeter/verify",
        json={"label": "Ammeter, series", "label_short": "A"},
    )
    assert v_node.status_code == 200
    v_edge = teacher.post(
        f"/api/teacher/diagrams/{cid}/ohms-law-circuit/edges/e3/verify",
        json={"connection_type": "series loop", "verified": True},
    )
    assert v_edge.status_code == 200

    updated = student.get(f"/api/chapters/{cid}/diagrams").json()["diagrams"][0]
    assert next(n for n in updated["nodes"] if n["id"] == "ammeter")["verified"] is True
    assert next(e for e in updated["edges"] if e["id"] == "e3")["verified"] is True


def test_ocr_cross_check_flags_low_confidence_and_mismatch(tmp_path) -> None:
    diagram = Diagram(
        id="c1",
        title="Test",
        page=1,
        summary="Test",
        nodes=[
            DiagramNode(
                id="b1",
                kind="battery",
                label="Battery 6 V",
                label_short="6 V",
                x=20,
                y=50,
                verified=True,
                page=1,
                detail="6 V cell",
                confidence=0.92,
            ),
            DiagramNode(
                id="a1",
                kind="ammeter",
                label="Ammeter",
                label_short="A",
                x=80,
                y=50,
                verified=True,
                page=1,
                detail="Ammeter",
                confidence=0.71,
            ),
        ],
        edges=[
            DiagramEdge(
                id="e1",
                source="b1",
                target="a1",
                connection_type="series",
                confidence=0.9,
                verified=True,
            )
        ],
    )
    checked = cross_check_diagram_with_ocr(
        diagram,
        [("6", 0.95), ("V", 0.92), ("A", 0.7)],
        confidence_threshold=0.80,
    )
    nodes = {n.id: n for n in checked.nodes}
    assert nodes["b1"].verified is True
    assert nodes["a1"].verified is False
    assert nodes["a1"].verification_state == "ocr-checked"
    assert checked.edges[0].verified is False

    # OcrDiagramExtractor reports simulated=False and never fabricates components when offline.
    settings = Settings(data_dir=tmp_path / "data", diagram="ocr", _env_file=None)
    extractor = create_diagram_extractor(settings)
    assert isinstance(extractor, OcrDiagramExtractor)
    assert extractor.simulated is False
    assert extractor.diagrams_for("any-sha") == []

    def fake_tsv(_png: bytes, _lang: str, _dpi: int, _t: float) -> str:
        return (
            "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n"
            "5\t1\t1\t1\t1\t1\t10\t10\t50\t20\t75.0\tBattery\n"
            "5\t1\t1\t1\t2\t1\t10\t40\t50\t20\t72.0\tResistor\n"
        )

    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 200, 120), False)
    pix.set_rect(pix.irect, (240, 240, 240))
    tiny_png = bytes(pix.tobytes("png"))

    def offline_http(
        _base: str, _method: str, _path: str, _payload: dict | None, _timeout: float
    ) -> tuple[int, dict]:
        raise urllib.error.URLError("connection refused")

    offline_diag = analyze_diagram_image(
        tiny_png,
        diagram_id="d1",
        title="Analyzed",
        page=1,
        settings=settings,
        ocr_runner=fake_tsv,
        http_fn=offline_http,
    )
    assert offline_diag.origin == "ocr-checked"
    assert offline_diag.status == "model_unavailable"
    assert offline_diag.ocr is not None
    assert [t.text for t in offline_diag.ocr.tokens] == ["Battery", "Resistor"]
    # Expose only genuine unverified OCR label boxes (no fabricated components or edges).
    assert [n.kind for n in offline_diag.nodes] == ["label", "label"]
    assert [n.label for n in offline_diag.nodes] == ["Battery", "Resistor"]
    assert all(not n.verified for n in offline_diag.nodes)
    assert offline_diag.edges == []


def test_diagram_preprocessing_optics_graphs_and_signature_guard(
    teacher: TestClient, tmp_path: Path
) -> None:
    settings = Settings(data_dir=tmp_path / "data", diagram="ocr", _env_file=None)

    def _mock_vision_http(vision_payload: dict):
        def _http(
            _base: str, _method: str, path: str, _payload: dict | None, _timeout: float
        ) -> tuple[int, dict]:
            if path.endswith("/api/tags"):
                return 200, {"models": [{"name": "qwen3-vl:2b"}]}
            return 200, {
                "model": "qwen3-vl:2b",
                "message": {"role": "assistant", "content": json.dumps(vision_payload)},
                "done_reason": "stop",
            }

        return _http

    def fake_optics_tsv(_png: bytes, _lang: str, _dpi: int, _t: float) -> str:
        return (
            "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n"
            "5\t1\t1\t1\t1\t1\t10\t10\t80\t20\t85.0\tConvex\n"
            "5\t1\t1\t1\t1\t2\t95\t10\t50\t20\t85.0\tlens\n"
            "5\t1\t1\t1\t2\t1\t10\t40\t80\t20\t82.0\tIncident\n"
            "5\t1\t1\t1\t2\t2\t95\t40\t40\t20\t82.0\tray\n"
        )

    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 240, 140), False)
    pix.set_rect(pix.irect, (240, 240, 240))
    tiny_png = bytes(pix.tobytes("png"))

    optics_payload = {
        "diagram_type": "optics",
        "visible_title": "Converging lens",
        "visible_labels": ["Convex lens", "Incident ray"],
        "purpose": "Shows light bending through a convex lens.",
        "how_it_works": "The incident ray converges after passing through the convex lens.",
        "components": [
            {
                "name": "Convex lens",
                "kind": "lens",
                "label_short": "Convex lens",
                "role": "Refracts incoming light.",
                "x_pct": 50,
                "y_pct": 50,
                "uncertain": False,
            },
            {
                "name": "Incident ray",
                "kind": "ray",
                "label_short": "Incident ray",
                "role": "Incoming beam.",
                "x_pct": 20,
                "y_pct": 50,
                "uncertain": False,
            },
        ],
        "relationships": [
            {
                "source": "Incident ray",
                "target": "Convex lens",
                "relation": "flow",
                "description": "Incident ray enters the convex lens.",
                "uncertain": False,
            }
        ],
        "uncertainties": [],
        "missing_or_unreadable": [],
    }

    optics = analyze_diagram_image(
        tiny_png,
        diagram_id="optics-1",
        title="Converging lens",
        page=3,
        settings=settings,
        ocr_runner=fake_optics_tsv,
        http_fn=_mock_vision_http(optics_payload),
    )
    assert optics.domain == "optics"
    assert optics.status == "complete"
    assert {n.kind for n in optics.nodes} == {"lens", "ray"}
    assert len(optics.edges) == 1

    def fake_graph_tsv(_png: bytes, _lang: str, _dpi: int, _t: float) -> str:
        return (
            "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n"
            "5\t1\t1\t1\t1\t1\t10\t10\t80\t20\t85.0\tX-axis\n"
            "5\t1\t1\t1\t2\t1\t10\t40\t80\t20\t82.0\tPoint A\n"
        )

    graph_payload = {
        "diagram_type": "graph",
        "visible_title": "V-I Graph",
        "visible_labels": ["X-axis", "Point A"],
        "purpose": "Plots measured points along axes.",
        "how_it_works": "Point A sits above the horizontal X-axis.",
        "components": [
            {
                "name": "X-axis",
                "kind": "axis",
                "label_short": "X-axis",
                "role": "Horizontal reference axis.",
                "x_pct": 50,
                "y_pct": 85,
                "uncertain": False,
            },
            {
                "name": "Point A",
                "kind": "point",
                "label_short": "Point A",
                "role": "Plotted data point.",
                "x_pct": 40,
                "y_pct": 40,
                "uncertain": False,
            },
        ],
        "relationships": [],
        "uncertainties": [],
        "missing_or_unreadable": [],
    }

    graph = analyze_diagram_image(
        tiny_png,
        diagram_id="graph-1",
        title="V-I Graph",
        page=2,
        settings=settings,
        ocr_runner=fake_graph_tsv,
        http_fn=_mock_vision_http(graph_payload),
    )
    assert graph.domain == "graph"
    assert {n.kind for n in graph.nodes} == {"axis", "point"}

    ch = upload_chapter(teacher, notes=False)
    bad_img = teacher.post(
        f"/api/teacher/chapters/{ch['id']}/diagrams/analyze",
        data={"page": "1"},
        files={"image": ("spoof.png", b"NOTAPNG", "image/png")},
    )
    assert bad_img.status_code == 422
