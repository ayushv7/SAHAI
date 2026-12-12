"""API models. These mirror packages/shared/src/api.ts; keep the two in step."""

from typing import Literal

from pydantic import BaseModel, Field, SecretStr, field_validator

from saha_server.ulr import UlrDocument, UlrSummary

__all__ = ["UlrDocument", "UlrSummary"]

AppEnvironment = Literal["development", "test", "production"]
ProviderKind = Literal["speech", "tutor", "diagram"]
DiagnosticProviderKind = Literal["speech", "tutor", "diagram", "ocr"]
ProviderState = Literal["healthy", "degraded", "unavailable", "simulated"]
ChapterFileKind = Literal["pdf", "notes", "shared"]
ChunkSource = Literal["pdf", "notes", "transcript"]
SessionStatus = Literal["live", "ended"]
AnswerMode = Literal["standard", "simpler", "example", "steps"]
AnswerOrigin = Literal["cached", "local-model", "cloud", "demo"]
TutorToolName = Literal[
    "search_lesson",
    "open_lesson_section",
    "explore_diagram",
    "simplify_explanation",
    "read_aloud",
    "generate_quiz",
]


class ProviderStatus(BaseModel):
    kind: ProviderKind
    name: str
    simulated: bool


class ProviderDiagnostic(BaseModel):
    kind: DiagnosticProviderKind
    name: str
    state: ProviderState
    simulated: bool
    detail: str | None = None


class DatabaseHealth(BaseModel):
    ok: bool
    schema_version: int
    integrity: str


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    lan_host: str
    providers: list[ProviderStatus]
    environment: AppEnvironment = "development"


class ReadinessResponse(BaseModel):
    status: Literal["healthy", "degraded", "unavailable"]
    environment: AppEnvironment
    database: DatabaseHealth
    providers: list[ProviderDiagnostic]


class ChapterSummary(BaseModel):
    id: int
    subject: str
    title: str
    created_at: str


class ChapterFile(BaseModel):
    id: int
    kind: ChapterFileKind
    filename: str
    url: str
    size_bytes: int


class Chunk(BaseModel):
    id: int
    source: ChunkSource
    page: int | None
    text: str
    # Set when `text` is a machine translation: the source text and its language.
    original: str | None = None
    original_lang: str | None = None
    # Numbers, units or formulas did not survive translation; check against the original.
    needs_review: bool = False
    # "Local model" or "Cloud · online (Grok)" for a translated chunk.
    translated_by: str | None = None


class TranscriptLine(BaseModel):
    seq: int
    text: str
    offset_ms: int
    # True once a teacher has corrected the line.
    corrected: bool = False


class SessionSummary(BaseModel):
    id: int
    chapter_id: int
    chapter_title: str
    subject: str
    status: SessionStatus
    started_at: str
    ended_at: str | None


class Transcript(BaseModel):
    session: SessionSummary
    lines: list[TranscriptLine]


class ChapterDetail(ChapterSummary):
    files: list[ChapterFile]
    chunks: list[Chunk]
    transcripts: list[Transcript]
    ulr_summary: UlrSummary | None = None


class StartSessionRequest(BaseModel):
    chapter_id: int


class AnswerModes(BaseModel):
    """Other versions of an answer. None where the chapter has no grounded version."""

    simpler: str | None = None
    example: str | None = None
    steps: list[str] | None = None


class CachedAnswer(BaseModel):
    id: str
    question: str
    variants: list[str]
    answer: str
    pages: list[int]
    modes: AnswerModes = AnswerModes()


class TutorPack(BaseModel):
    provider: ProviderStatus
    answers: list[CachedAnswer]


class TutorAskRequest(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    mode: AnswerMode = "standard"
    # Optional hint of passage IDs retrieved in the browser. Always validated against DB chunks.
    passage_ids: list[int] | None = Field(default=None, max_length=10)
    diagram_id: str | None = Field(default=None, max_length=100)
    follow_up_context: str | None = Field(default=None, max_length=500)

    @field_validator("question")
    @classmethod
    def _clean_question(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Enter a question.")
        return cleaned


class TutorCitation(BaseModel):
    chunk_id: int
    source: ChunkSource
    page: int | None
    start: int = Field(ge=0)
    end: int = Field(ge=0)


class TutorAnswerSentence(BaseModel):
    text: str
    citation: TutorCitation | None = None


class TutorRetrievedPassage(BaseModel):
    chunk_id: int
    source: ChunkSource
    page: int | None
    text: str
    relevance: float = Field(ge=0.0, le=1.0)
    cited: bool


class TutorRetrievalTrace(BaseModel):
    searched: int
    used: list[TutorRetrievedPassage]


class TutorToolAction(BaseModel):
    tool: TutorToolName
    label: str
    page: int | None = None
    chunk_id: int | None = None
    diagram_id: str | None = None
    query: str | None = None
    mode: AnswerMode | None = None


class TutorAskResponse(BaseModel):
    kind: Literal["answer", "no-answer"]
    chapter_id: int
    origin: AnswerOrigin | None = None
    mode: AnswerMode = "standard"
    format: Literal["paragraph", "steps"] = "paragraph"
    sentences: list[TutorAnswerSentence] = []
    available_modes: list[AnswerMode] = []
    reason: Literal["off-topic", "uncovered"] | None = None
    retrieval: TutorRetrievalTrace
    fallback_reason: str | None = None
    suggested_actions: list[TutorToolAction] = []


class QuizQuestion(BaseModel):
    id: str
    topic: str
    page: int
    prompt: str
    options: list[str]
    answer_index: int
    explanation: str
    hint: str | None = None
    origin: Literal["verified-fixture", "generated-ulr", "generated-local"] | None = None


class Quiz(BaseModel):
    """Questions for a chapter; empty when there is no quiz for it."""

    questions: list[QuizQuestion]
    verified: bool | None = None
    source_label: str | None = None


class QuizAttempt(BaseModel):
    # Client-generated UUID, so a retried upload is stored once.
    id: str = Field(min_length=8, max_length=64)
    chapter_id: int
    question_id: str
    chosen_index: int = Field(ge=0)
    correct: bool
    answered_at: str


class RejectedAttempt(BaseModel):
    id: str
    reason: str


class SyncResult(BaseModel):
    accepted: list[str]
    rejected: list[RejectedAttempt]


DiagramNodeKind = Literal[
    "battery",
    "cell",
    "resistor",
    "ammeter",
    "voltmeter",
    "wire",
    "junction",
    "switch",
    "bulb",
    "lens",
    "mirror",
    "ray",
    "axis",
    "point",
    "process",
    "decision",
    "start_end",
    "block",
    "node",
    "arrow",
    "organ",
    "structure",
    "legend",
    "label",
    "unknown",
    "other",
]
VerificationState = Literal[
    "model-proposed",
    "ocr-checked",
    "teacher-verified",
    "cached-verified",
    "local-vision",
    "cloud-openrouter",
]
DiagramDomain = Literal[
    "circuit",
    "optics",
    "graph",
    "flowchart",
    "block",
    "process",
    "network",
    "chart",
    "biological",
    "technical",
    "other",
]
DiagramOrigin = Literal[
    "preverified",
    "model-proposed",
    "ocr-checked",
    "teacher-verified",
    "cached-verified",
    "local-vision",
    "cloud-openrouter",
]
DiagramAnalysisStatus = Literal[
    "queued",
    "rendering_page",
    "detecting_diagram",
    "extracting_labels",
    "running_local_vision",
    "building_relationships",
    "validating_results",
    "complete",
    "partial",
    "needs_review",
    "model_unavailable",
    "ocr_unavailable",
    "failed",
]
EvidenceBasis = Literal[
    "directly_observed",
    "geometric_pixel",
    "model_inferred",
    "uncertain",
]
RelationshipVerificationStatus = Literal[
    "teacher_verified",
    "visually_verified",
    "geometric_supported",
    "model_inferred",
    "uncertain",
]


class DiagramBox(BaseModel):
    x0: float = Field(ge=0.0)
    y0: float = Field(ge=0.0)
    x1: float = Field(ge=0.0)
    y1: float = Field(ge=0.0)


class DiagramOcrToken(BaseModel):
    text: str
    x0: float = Field(ge=0.0, le=100.0)
    y0: float = Field(ge=0.0, le=100.0)
    x1: float = Field(ge=0.0, le=100.0)
    y1: float = Field(ge=0.0, le=100.0)
    confidence: float = Field(ge=0.0, le=1.0)
    line_index: int = Field(default=0, ge=0)
    source: Literal["tesseract", "pdf-text"] = "tesseract"


class DiagramOcrResult(BaseModel):
    engine: str
    status: Literal["ok", "empty", "unavailable", "failed"]
    mean_confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    raw_text: str = ""
    tokens: list[DiagramOcrToken] = []
    error: str | None = None


class DiagramExplanation(BaseModel):
    purpose: str = ""
    how_it_works: str = ""
    directional_flow: str | None = None
    narrative: str = ""
    working_steps: list[str] = []
    important_observations: list[str] = []
    uncertainties: list[str] = []
    missing_info: list[str] = []


class DiagramNode(BaseModel):
    id: str
    kind: DiagramNodeKind
    label: str
    # Drawn on the diagram; empty for parts drawn without text (junction dots).
    label_short: str
    # Position on a 0-100 square canvas; y grows downwards.
    x: float = Field(ge=0, le=100)
    y: float = Field(ge=0, le=100)
    # False when nobody has checked the extracted label; DiagramVoice speaks a warning.
    verified: bool
    page: int
    detail: str
    ocr_text: str | None = None
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    verification_state: VerificationState | None = None
    bbox: DiagramBox | None = None
    symbol: str | None = None
    uncertain: bool = False
    evidence_basis: EvidenceBasis | None = None


class DiagramEdge(BaseModel):
    id: str
    source: str
    target: str
    # Bend points of the wire, for drawing and for animating focus along it.
    via: list[tuple[float, float]] = []
    connection_type: str | None = None
    direction: str | None = None
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    verified: bool = True
    verification_state: VerificationState | None = None
    evidence_basis: EvidenceBasis | None = None
    evidence_details: list[str] = []
    verification_status: RelationshipVerificationStatus | None = None
    description: str | None = None


class Diagram(BaseModel):
    id: str
    title: str
    page: int
    summary: str
    nodes: list[DiagramNode]
    edges: list[DiagramEdge]
    domain: DiagramDomain = "circuit"
    origin: DiagramOrigin = "preverified"
    status: DiagramAnalysisStatus = "complete"
    source_type: Literal["pdf", "docx", "image"] = "pdf"
    section_label: str | None = None
    bbox: DiagramBox | None = None
    crop_url: str | None = None
    crop_hash: str | None = None
    detection_method: str | None = None
    detection_confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    needs_review: bool = False
    ocr: DiagramOcrResult | None = None
    explanation: DiagramExplanation | None = None
    visible_title: str | None = None
    visible_labels: list[str] = []
    uncertainties: list[str] = []
    missing_info: list[str] = []
    model_id: str | None = None
    pipeline_version: str | None = None
    cached: bool = False
    analyzed_at: str | None = None
    processing_ms: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    analysis_job_id: str | None = None


class DiagramSet(BaseModel):
    extractor: ProviderStatus
    diagrams: list[Diagram]


class DiagramAnalysisJob(BaseModel):
    job_id: str
    chapter_id: int
    doc_sha256: str
    diagram_id: str
    page: int
    crop_hash: str | None = None
    status: DiagramAnalysisStatus
    stage_detail: str = ""
    cached: bool = False
    error_code: str | None = None
    error_message: str | None = None
    processing_ms: int | None = None
    partial_diagram: Diagram | None = None
    diagram: Diagram | None = None
    created_at: str
    updated_at: str


class DiagramRuntimeHealth(BaseModel):
    runtime_available: bool
    runtime_name: str
    model_name: str
    model_available: bool
    ocr_available: bool
    ocr_engine: str
    device: str
    last_success_at: str | None = None
    queued_jobs: int = 0
    running_jobs: int = 0
    pipeline_version: str
    detail: str | None = None
    cloud_configured: bool = False
    cloud_provider: str = "OpenRouter"
    cloud_model: str = "nvidia/nemotron-3.5-super-vl:free"


CloudHealthStatus = Literal[
    "ready",
    "not_configured",
    "model_unavailable",
    "internet_unavailable",
    "rate_limited",
    "auth_failed",
    "service_error",
]


class CloudDiagramHealth(BaseModel):
    status: CloudHealthStatus
    ready: bool
    provider: str = "OpenRouter"
    model_id: str = "nvidia/nemotron-3.5-super-vl:free"
    model_name: str = "Nemotron 3.5 Super VL (free)"
    model_license: str = "OpenMDW-1.1"
    usage_note: str = "Free tier, rate limited"
    message: str
    admin_instructions: str | None = None
    rate_limit_remaining: str | None = None
    rate_limit_reset: str | None = None
    checked_at: str | None = None


class AnalyzeDiagramsRequest(BaseModel):
    page: int | None = Field(default=None, ge=1)
    diagram_id: str | None = Field(default=None, max_length=120)
    force: bool = False
    preload_next: bool = True
    use_cloud: bool = False
    use_opensource_cloud: bool = False
    cloud_base_url: str | None = Field(default=None, max_length=240)
    cloud_model: str | None = Field(default=None, max_length=140)


class DiagramAskRequest(BaseModel):
    question: str = Field(min_length=1, max_length=600)
    use_cloud: bool = False

    @field_validator("question")
    @classmethod
    def _clean_q(cls, value: str) -> str:
        cleaned = " ".join(value.split()).strip()
        if not cleaned:
            raise ValueError("Enter a question about this diagram.")
        return cleaned


class DiagramAskResponse(BaseModel):
    answer: str
    uncertainties: list[str] = []
    model_id: str
    origin: Literal["cloud-free", "local-vision", "deterministic-fallback"]
    rate_limit_remaining: str | None = None


# ---------- Teacher server ----------


class TeacherHealth(BaseModel):
    lan_host: str
    student_port: int
    pin_set: bool
    speech: ProviderStatus | None = None
    environment: AppEnvironment = "development"


class AudioChunkResponse(BaseModel):
    lines: list[TranscriptLine]
    retained: bool = False


class AuthStatus(BaseModel):
    pin_set: bool
    logged_in: bool
    # Sent on every write as X-CSRF-Token; only present when logged in.
    csrf_token: str | None = None


class PinRequest(BaseModel):
    pin: str = Field(min_length=6, max_length=12, pattern=r"^[0-9]+$")


class ConnectedDevice(BaseModel):
    id: str
    label: str
    joined_at: str


class CorrectLineRequest(BaseModel):
    text: str = Field(min_length=1, max_length=500)


class ReviewItem(BaseModel):
    """A diagram label or connection edge nobody has checked yet."""

    chapter_id: int
    chapter_title: str
    diagram_id: str
    diagram_title: str
    node_id: str
    label: str
    label_short: str
    page: int
    detail: str
    item_kind: Literal["node", "edge"] = "node"
    edge_id: str | None = None
    connection_type: str | None = None
    confidence: float | None = None
    ocr_text: str | None = None
    reason: str | None = None


class VerifyLabelRequest(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    label_short: str = Field(max_length=40)


class VerifyEdgeRequest(BaseModel):
    connection_type: str | None = Field(default=None, max_length=60)
    verified: bool = True


class TopicInsight(BaseModel):
    topic: str
    answers: int
    correct: int


class ChapterInsights(BaseModel):
    """Aggregate only: answers from every device together, never per student."""

    chapter_id: int
    chapter_title: str
    answers: int
    topics: list[TopicInsight]


class StudentDocumentOptions(BaseModel):
    enabled: bool
    # Installed Tesseract packs, e.g. ["eng", "hin"]; "auto" uses all of them.
    ocr_languages: list[str]
    translation: bool
    # The school turned on Grok translation; a student may choose it per upload.
    cloud_translation: bool = False
    max_upload_bytes: int


class UploadJobStatus(BaseModel):
    job_id: str
    status: Literal["queued", "processing", "done", "error"]
    stage: Literal[
        "queued",
        "reading",
        "ocr",
        "structuring",
        "translating",
        "diagrams",
        "saving",
        "done",
        "error",
    ]
    current_page: int = 0
    total_pages: int = 0
    ocr_pages: int = 0
    message: str = ""
    chapter_id: int | None = None
    chapter: ChapterDetail | None = None
    error: str | None = None


class Overview(BaseModel):
    chapters: int
    classes_held: int
    answers: int
    correct: int
    live: SessionSummary | None
    recent: list[ChapterSummary]


class TeacherChapterQuiz(BaseModel):
    chapter_id: int
    questions: list[QuizQuestion]
    origin: str
    verified: bool


class SaveQuizRequest(BaseModel):
    questions: list[QuizQuestion]
    verified: bool = True


# ---- Lesson notes from a recording (Spec2 §0.3) ----

NoteKind = Literal["key_point", "definition", "formula", "example", "question", "action"]


class NotePoint(BaseModel):
    kind: NoteKind
    text: str = Field(min_length=1, max_length=600)
    # Transcript lines (seq) that support the point; the validator checks them.
    source_line_seqs: list[int] = Field(min_length=1, max_length=12)


class NoteSection(BaseModel):
    heading: str = Field(min_length=1, max_length=160)
    points: list[NotePoint] = Field(min_length=1, max_length=40)


class LessonNotes(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    sections: list[NoteSection] = Field(min_length=1, max_length=20)


class SavedNotes(BaseModel):
    id: int
    owner_kind: Literal["teacher", "student"]
    session_id: int | None
    chapter_id: int | None
    created_at: str
    model: str
    notes: LessonNotes
    # Points the validator removed because their cited lines did not support them.
    dropped_points: int = 0


class StudentRecordingSetting(BaseModel):
    allowed: bool


# ---- Experimental sign view (Spec2 §0.4) ----

SignLanguage = Literal["isl", "asl"]


class SignToken(BaseModel):
    gloss: str
    # True when no verified clip exists: the client shows the word letter by letter.
    fingerspell: bool
    clip_url: str | None = None


class SignGlossRequest(BaseModel):
    text: str = Field(min_length=1, max_length=400)
    language: SignLanguage | None = None


class SignGlossResponse(BaseModel):
    language: SignLanguage
    tokens: list[SignToken]
    # "local-model": sign-language word order from the local model; "word-order": English order.
    glossed_by: Literal["local-model", "word-order"]


class SignClip(BaseModel):
    id: int
    language: SignLanguage
    gloss: str
    url: str
    verified_at: str


# ---- Optional cloud model (Spec2 §0.6). The key is write-only: never returned. ----


class CloudLogEntry(BaseModel):
    feature: str
    enabled: bool
    by: str
    at: float


class CloudStatus(BaseModel):
    configured: bool
    key_last4: str | None
    model: str | None
    enabled: dict[str, bool]
    label: str
    log: list[CloudLogEntry]


class CloudKeyRequest(BaseModel):
    # None or empty clears the key.
    api_key: SecretStr | None = Field(default=None)


class CloudModelRequest(BaseModel):
    model: str = Field(min_length=1, max_length=120, pattern=r"^[A-Za-z0-9._:\-]+$")


class CloudFeatureRequest(BaseModel):
    enabled: bool
    disclosure_accepted: bool = False


# ---- SAHA Voice agent (Spec2 §8.2) ----

EvidenceType = Literal[
    "Source-grounded", "Deterministically checked", "AI-generated explanation", "Uncertain"
]


class VoiceAskRequest(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    diagram_id: str | None = Field(default=None, max_length=80)
    section_id: int | None = None


class VoiceToolUse(BaseModel):
    tool: str
    ok: bool
    note: str


class VoiceAction(BaseModel):
    type: Literal["open_section", "read_aloud"]
    chunk_id: int | None = None


class VoiceAskResponse(BaseModel):
    chapter_id: int
    # "local-model" when the model chose the tools; "demo" for the keyword router.
    origin: AnswerOrigin
    evidence: EvidenceType
    sentences: list[TutorAnswerSentence]
    tools: list[VoiceToolUse]
    actions: list[VoiceAction] = []
    questions: list[QuizQuestion] = []


# ---- The document as it looks: page images with hover regions ----


class PageRegion(BaseModel):
    kind: Literal["sentence", "diagram"]
    # Fractions of the page width and height (0-1), so the client scales them with the image.
    x0: float
    y0: float
    x1: float
    y1: float
    text: str
    diagram_id: str | None = None
    status: DiagramAnalysisStatus | None = None
    needs_review: bool = False


class PageLayout(BaseModel):
    number: int
    width: float
    height: float
    regions: list[PageRegion]
    kind: Literal["pdf", "docx", "image"] = "pdf"
    section_label: str | None = None
    paragraphs: list[str] = []
    tables: list[list[list[str]]] = []
    diagrams: list[Diagram] = []


# ---- Central voice command navigation & adaptive sensory tuning ----


class PageAnchorInfo(BaseModel):
    id: str = Field(max_length=80)
    href: str = Field(max_length=96)
    kind: Literal["heading", "section", "diagram", "control", "landmark"] = "section"
    label: str = Field(max_length=160)
    y_pct: int = Field(default=0, ge=0, le=100)
    scroll_y: int = Field(default=0, ge=0)
    in_view: bool = True


class PageControlInfo(BaseModel):
    id: str = Field(max_length=60)
    kind: Literal["button", "link", "radio", "checkbox", "summary", "tab"] = "button"
    label: str = Field(max_length=160)
    state: str = Field(default="", max_length=60)
    in_view: bool = True
    y_pct: int = Field(default=0, ge=0, le=100)
    scroll_y: int = Field(default=0, ge=0)
    href: str = Field(default="", max_length=96)


class PageHeadingInfo(BaseModel):
    id: str = Field(max_length=80)
    level: int = Field(default=2, ge=1, le=6)
    text: str = Field(max_length=160)
    in_view: bool = True
    y_pct: int = Field(default=0, ge=0, le=100)
    scroll_y: int = Field(default=0, ge=0)
    href: str = Field(default="", max_length=96)


class VoicePageContext(BaseModel):
    url: str = Field(default="/", max_length=240)
    page_title: str = Field(default="", max_length=200)
    scroll_pct: int = Field(default=0, ge=0, le=100)
    doc_height: int = Field(default=0, ge=0)
    headings: list[PageHeadingInfo] = Field(default=[], max_length=24)
    controls: list[PageControlInfo] = Field(default=[], max_length=50)
    anchors: list[PageAnchorInfo] = Field(default=[], max_length=70)
    visible_text: str = Field(default="", max_length=2000)


class VoiceNavigateRequest(BaseModel):
    transcript: str = Field(min_length=1, max_length=500)
    current_path: str = Field(default="/", max_length=200)
    pathways: list[str] = Field(default=[], max_length=10)
    page_context: VoicePageContext | None = None

    @field_validator("transcript")
    @classmethod
    def _clean_transcript(cls, value: str) -> str:
        cleaned = " ".join(value.split()).strip()
        if not cleaned:
            raise ValueError("Speak or enter a navigation command.")
        return cleaned


VoiceActionKind = Literal[
    "navigate",
    "click_control",
    "scroll",
    "answer",
    "adjust_setting",
    "none",
]


class VoiceNavigateResponse(BaseModel):
    transcript: str
    action: VoiceActionKind = "navigate"
    resolved: bool
    route: str | None = None
    title: str
    reason: str
    confidence: float = Field(ge=0.0, le=1.0)
    origin: Literal["local-ai", "deterministic-fallback"]
    setting_patch: dict[str, str | int | bool] | None = None
    target_control_id: str | None = None
    scroll_direction: Literal["down", "up", "top", "bottom"] | None = None
    scroll_heading_id: str | None = None
    scroll_element_id: str | None = None
    scroll_pct_target: int | None = None
    scroll_href: str | None = None
    answer_text: str | None = None
    speak: bool = False


AdaptiveProperty = Literal["text", "highlight", "contrast"]


class AdaptiveHistoryItem(BaseModel):
    property: AdaptiveProperty
    level: int = Field(ge=1, le=5)
    rating: int = Field(ge=1, le=5)
    applied_level: int = Field(ge=1, le=5)


class AdaptiveTuneRequest(BaseModel):
    property: AdaptiveProperty
    current_level: int = Field(ge=1, le=5)
    rating: int = Field(ge=1, le=5)
    pathways: list[str] = Field(default=[], max_length=10)
    preferred_direction: Literal[-1, 1] | None = None
    history: list[AdaptiveHistoryItem] = Field(default=[], max_length=20)


class AdaptiveTuneResponse(BaseModel):
    property: AdaptiveProperty
    new_level: int = Field(ge=1, le=5)
    direction: Literal[-1, 1]
    settled: bool
    reason: str
    origin: Literal["local-ai", "profile-rule"]
