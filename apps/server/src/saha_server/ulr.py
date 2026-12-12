"""Universal Lesson Representation (ULR) schemas.

Mirrors the ULR TypeScript types in ``packages/shared/src/api.ts``.
Every extracted element keeps its 1-based source page, extraction method,
``source`` vs ``derived`` origin, confidence, and uncertainty flags.
"""

from typing import Literal

from pydantic import BaseModel, Field

ExtractionMethod = Literal[
    "pymupdf-text",
    "tesseract-ocr",
    "pymupdf-table",
    "pymupdf-image",
    "heuristic",
    "empty",
]
ContentOrigin = Literal["source", "derived"]
TextBlockKind = Literal["heading", "paragraph", "list_item", "caption", "note"]
UlrQuestionKind = Literal["exercise", "example", "activity", "inline"]


class BoundingBox(BaseModel):
    x0: float = Field(ge=0.0)
    y0: float = Field(ge=0.0)
    x1: float = Field(ge=0.0)
    y1: float = Field(ge=0.0)


class Provenance(BaseModel):
    """Where an extracted element came from and how reliable it is."""

    page: int = Field(ge=1)
    method: ExtractionMethod
    origin: ContentOrigin = "source"
    confidence: float = Field(ge=0.0, le=1.0)
    uncertain: bool = False
    uncertainty_reason: str | None = None
    bbox: BoundingBox | None = None
    language: str | None = None
    cached: bool = False


class UlrLearningObjective(BaseModel):
    id: str
    text: str
    provenance: Provenance


class UlrTextBlock(BaseModel):
    id: str
    kind: TextBlockKind
    text: str
    section_id: str | None = None
    level: int | None = Field(default=None, ge=1, le=6)
    provenance: Provenance


class UlrSection(BaseModel):
    id: str
    title: str
    level: int = Field(default=1, ge=1, le=6)
    page_start: int = Field(ge=1)
    page_end: int = Field(ge=1)
    block_ids: list[str] = []
    provenance: Provenance


class UlrEquation(BaseModel):
    id: str
    raw_text: str
    normalized: str | None = None
    provenance: Provenance


class UlrTable(BaseModel):
    id: str
    caption: str | None = None
    headers: list[str] = []
    rows: list[list[str]] = []
    provenance: Provenance


class UlrFigure(BaseModel):
    id: str
    reference_label: str
    caption: str | None = None
    image_count: int = Field(default=0, ge=0)
    component_ids: list[str] = []
    provenance: Provenance


class UlrDiagramComponent(BaseModel):
    id: str
    figure_id: str
    label: str
    provenance: Provenance


class UlrRelationship(BaseModel):
    id: str
    figure_id: str
    source_id: str
    target_id: str
    relation: str
    provenance: Provenance


class UlrQuestion(BaseModel):
    id: str
    prompt: str
    kind: UlrQuestionKind = "inline"
    provenance: Provenance


class UlrPageSummary(BaseModel):
    page: int = Field(ge=1)
    method: ExtractionMethod
    selectable_chars: int = Field(ge=0)
    ocr_applied: bool = False
    ocr_cached: bool = False
    ocr_language: str | None = None
    image_count: int = Field(ge=0)
    confidence: float = Field(ge=0.0, le=1.0)
    uncertain: bool = False
    uncertainty_reason: str | None = None
    text_preview: str = ""


class UlrSummary(BaseModel):
    schema_version: str = "1.0"
    original_file_preserved: bool = True
    ocr_language: str | None = None
    total_pages: int = Field(ge=0)
    ocr_pages: int = Field(ge=0)
    cached_ocr_pages: int = Field(ge=0)
    empty_pages: int = Field(ge=0)
    uncertain_pages: list[int] = []
    section_count: int = Field(ge=0)
    text_block_count: int = Field(ge=0)
    equation_count: int = Field(ge=0)
    table_count: int = Field(ge=0)
    figure_count: int = Field(ge=0)
    question_count: int = Field(ge=0)
    learning_objective_count: int = Field(ge=0)
    warnings: list[str] = []


class UlrDocument(BaseModel):
    """Complete structured Universal Lesson Representation for a chapter PDF."""

    schema_version: str = "1.0"
    chapter_id: int | None = None
    subject: str
    title: str
    educational_level: str | None = None
    pdf_sha256: str
    original_filename: str
    original_file_preserved: bool = True
    ocr_language: str | None = None
    pages: list[UlrPageSummary] = []
    learning_objectives: list[UlrLearningObjective] = []
    sections: list[UlrSection] = []
    text_blocks: list[UlrTextBlock] = []
    equations: list[UlrEquation] = []
    tables: list[UlrTable] = []
    figures: list[UlrFigure] = []
    diagram_components: list[UlrDiagramComponent] = []
    relationships: list[UlrRelationship] = []
    questions: list[UlrQuestion] = []
    warnings: list[str] = []

    def summary(self) -> UlrSummary:
        return UlrSummary(
            schema_version=self.schema_version,
            original_file_preserved=self.original_file_preserved,
            ocr_language=self.ocr_language,
            total_pages=len(self.pages),
            ocr_pages=sum(1 for p in self.pages if p.ocr_applied),
            cached_ocr_pages=sum(1 for p in self.pages if p.ocr_cached),
            empty_pages=sum(1 for p in self.pages if p.method == "empty"),
            uncertain_pages=[p.page for p in self.pages if p.uncertain],
            section_count=len(self.sections),
            text_block_count=len(self.text_blocks),
            equation_count=len(self.equations),
            table_count=len(self.tables),
            figure_count=len(self.figures),
            question_count=len(self.questions),
            learning_objective_count=len(self.learning_objectives),
            warnings=list(self.warnings),
        )
