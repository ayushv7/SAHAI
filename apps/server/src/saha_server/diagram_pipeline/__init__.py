"""Multi-stage local AI diagram analysis pipeline (extraction, OCR, vision, topology)."""

from saha_server.diagram_pipeline.extractor import (
    DocxSection,
    ExtractedCandidate,
    VectorPrimitiveSummary,
    extract_docx_structure,
    extract_image_diagram_candidates,
    extract_pdf_diagram_candidates,
)
from saha_server.diagram_pipeline.ocr import run_diagram_ocr
from saha_server.diagram_pipeline.topology import build_and_validate_diagram
from saha_server.diagram_pipeline.vision import (
    VisionAnalysisOutcome,
    analyze_with_local_vision,
    check_local_vision_runtime,
)

__all__ = [
    "DocxSection",
    "ExtractedCandidate",
    "VectorPrimitiveSummary",
    "VisionAnalysisOutcome",
    "analyze_with_local_vision",
    "build_and_validate_diagram",
    "check_local_vision_runtime",
    "extract_docx_structure",
    "extract_image_diagram_candidates",
    "extract_pdf_diagram_candidates",
    "run_diagram_ocr",
]
