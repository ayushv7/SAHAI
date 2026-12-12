import type { AnswerMode, AnswerOrigin, TutorToolAction } from './tutor';

/** Wire types shared by the web client and the FastAPI server (snake_case mirrors the JSON). */

export type AppEnvironment = 'development' | 'test' | 'production';
export type ProviderKind = 'speech' | 'tutor' | 'diagram';
export type DiagnosticProviderKind = 'speech' | 'tutor' | 'diagram' | 'ocr';
export type ProviderState = 'healthy' | 'degraded' | 'unavailable' | 'simulated';

export interface ProviderStatus {
  kind: ProviderKind;
  name: string;
  /** True when a demo implementation stands in for the real capability. */
  simulated: boolean;
}

export interface ProviderDiagnostic {
  kind: DiagnosticProviderKind;
  name: string;
  state: ProviderState;
  simulated: boolean;
  detail?: string | null;
}

export interface DatabaseHealth {
  ok: boolean;
  schema_version: number;
  integrity: string;
}

export interface HealthResponse {
  status: 'ok';
  /** LAN IPv4 address of the school server, used to build join links for other devices. */
  lan_host: string;
  providers: ProviderStatus[];
  environment?: AppEnvironment;
}

export interface ReadinessResponse {
  status: 'healthy' | 'degraded' | 'unavailable';
  environment: AppEnvironment;
  database: DatabaseHealth;
  providers: ProviderDiagnostic[];
}

export interface ChapterSummary {
  id: number;
  subject: string;
  title: string;
  created_at: string;
}

/** shared: a file the teacher shared during a live class. */
export type ChapterFileKind = 'pdf' | 'notes' | 'shared';

export interface ChapterFile {
  id: number;
  kind: ChapterFileKind;
  filename: string;
  url: string;
  size_bytes: number;
}

export type ChunkSource = 'pdf' | 'notes' | 'transcript';

export interface Chunk {
  id: number;
  source: ChunkSource;
  /** 1-based PDF page, or null for notes and transcripts. */
  page: number | null;
  text: string;
  /** Set when `text` is a machine translation: the source text and its language name. */
  original?: string | null;
  original_lang?: string | null;
  /** A number, unit or formula did not survive translation; check against the original. */
  needs_review?: boolean;
  /** "Local model" or "Cloud · online (Groq)". */
  translated_by?: string | null;
}

export interface TranscriptLine {
  seq: number;
  text: string;
  /** Milliseconds from the start of the session. */
  offset_ms: number;
  /** True once a teacher has corrected the line. */
  corrected?: boolean;
}

export type SessionStatus = 'live' | 'ended';

export interface SessionSummary {
  id: number;
  chapter_id: number;
  chapter_title: string;
  subject: string;
  status: SessionStatus;
  started_at: string;
  ended_at: string | null;
}

export interface Transcript {
  session: SessionSummary;
  lines: TranscriptLine[];
}

export interface ChapterDetail extends ChapterSummary {
  files: ChapterFile[];
  chunks: Chunk[];
  transcripts: Transcript[];
  ulr_summary?: UlrSummary | null;
}

export type ExtractionMethod =
  'pymupdf-text' | 'tesseract-ocr' | 'pymupdf-table' | 'pymupdf-image' | 'heuristic' | 'empty';

export type ContentOrigin = 'source' | 'derived';
export type TextBlockKind = 'heading' | 'paragraph' | 'list_item' | 'caption' | 'note';
export type UlrQuestionKind = 'exercise' | 'example' | 'activity' | 'inline';

export interface UlrBoundingBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface UlrProvenance {
  page: number;
  method: ExtractionMethod;
  origin: ContentOrigin;
  confidence: number;
  uncertain: boolean;
  uncertainty_reason?: string | null;
  bbox?: UlrBoundingBox | null;
  language?: string | null;
  cached: boolean;
}

export interface UlrLearningObjective {
  id: string;
  text: string;
  provenance: UlrProvenance;
}

export interface UlrTextBlock {
  id: string;
  kind: TextBlockKind;
  text: string;
  section_id?: string | null;
  level?: number | null;
  provenance: UlrProvenance;
}

export interface UlrSection {
  id: string;
  title: string;
  level: number;
  page_start: number;
  page_end: number;
  block_ids: string[];
  provenance: UlrProvenance;
}

export interface UlrEquation {
  id: string;
  raw_text: string;
  normalized?: string | null;
  provenance: UlrProvenance;
}

export interface UlrTable {
  id: string;
  caption?: string | null;
  headers: string[];
  rows: string[][];
  provenance: UlrProvenance;
}

export interface UlrFigure {
  id: string;
  reference_label: string;
  caption?: string | null;
  image_count: number;
  component_ids: string[];
  provenance: UlrProvenance;
}

export interface UlrDiagramComponent {
  id: string;
  figure_id: string;
  label: string;
  provenance: UlrProvenance;
}

export interface UlrRelationship {
  id: string;
  figure_id: string;
  source_id: string;
  target_id: string;
  relation: string;
  provenance: UlrProvenance;
}

export interface UlrQuestion {
  id: string;
  prompt: string;
  kind: UlrQuestionKind;
  provenance: UlrProvenance;
}

export interface UlrPageSummary {
  page: number;
  method: ExtractionMethod;
  selectable_chars: number;
  ocr_applied: boolean;
  ocr_cached: boolean;
  ocr_language?: string | null;
  image_count: number;
  confidence: number;
  uncertain: boolean;
  uncertainty_reason?: string | null;
  text_preview: string;
}

export interface UlrSummary {
  schema_version: string;
  original_file_preserved: boolean;
  ocr_language?: string | null;
  total_pages: number;
  ocr_pages: number;
  cached_ocr_pages: number;
  empty_pages: number;
  uncertain_pages: number[];
  section_count: number;
  text_block_count: number;
  equation_count: number;
  table_count: number;
  figure_count: number;
  question_count: number;
  learning_objective_count: number;
  warnings: string[];
}

export interface UlrDocument {
  schema_version: string;
  chapter_id?: number | null;
  subject: string;
  title: string;
  educational_level?: string | null;
  pdf_sha256: string;
  original_filename: string;
  original_file_preserved: boolean;
  ocr_language?: string | null;
  pages: UlrPageSummary[];
  learning_objectives: UlrLearningObjective[];
  sections: UlrSection[];
  text_blocks: UlrTextBlock[];
  equations: UlrEquation[];
  tables: UlrTable[];
  figures: UlrFigure[];
  diagram_components: UlrDiagramComponent[];
  relationships: UlrRelationship[];
  questions: UlrQuestion[];
  warnings: string[];
}

export interface UploadJobStatus {
  job_id: string;
  status: 'queued' | 'processing' | 'done' | 'error';
  stage:
    | 'queued'
    | 'reading'
    | 'ocr'
    | 'structuring'
    | 'translating'
    | 'diagrams'
    | 'saving'
    | 'done'
    | 'error';
  current_page: number;
  total_pages: number;
  ocr_pages: number;
  message: string;
  chapter_id?: number | null;
  chapter?: ChapterDetail | null;
  error?: string | null;
}

/** What the student server accepts for "My documents". */
export interface StudentDocumentOptions {
  enabled: boolean;
  /** Installed Tesseract packs, e.g. ["eng", "hin"]; "auto" uses all of them. */
  ocr_languages: string[];
  translation: boolean;
  /** The school turned on Groq translation; the student may choose it per upload. */
  cloud_translation?: boolean;
  max_upload_bytes: number;
}

export interface ApiError {
  detail: string;
}

export interface CachedAnswer {
  id: string;
  question: string;
  /** Other ways students phrase the same question. */
  variants: string[];
  answer: string;
  /** PDF pages the answer is drawn from. */
  pages: number[];
  /** Other versions; null where the chapter has no grounded version. */
  modes: {
    simpler?: string | null;
    example?: string | null;
    steps?: string[] | null;
  };
}

export interface TutorPack {
  provider: ProviderStatus;
  /** Empty when the server has no pre-written answers for this chapter. */
  answers: CachedAnswer[];
}

export interface TutorAskRequest {
  question: string;
  mode?: AnswerMode;
  /** Optional passage IDs from browser search; validated against the database on the server. */
  passage_ids?: number[];
  diagram_id?: string | null;
  follow_up_context?: string | null;
}

export interface TutorCitation {
  chunk_id: number;
  source: ChunkSource;
  page: number | null;
  start: number;
  end: number;
}

export interface TutorAnswerSentence {
  text: string;
  citation: TutorCitation | null;
}

export interface TutorRetrievedPassage {
  chunk_id: number;
  source: ChunkSource;
  page: number | null;
  text: string;
  relevance: number;
  cited: boolean;
}

export interface TutorRetrievalTrace {
  searched: number;
  used: TutorRetrievedPassage[];
}

export interface TutorAskResponse {
  kind: 'answer' | 'no-answer';
  chapter_id: number;
  origin: AnswerOrigin | null;
  mode: AnswerMode;
  format: 'paragraph' | 'steps';
  sentences: TutorAnswerSentence[];
  available_modes: AnswerMode[];
  reason: 'off-topic' | 'uncovered' | null;
  retrieval: TutorRetrievalTrace;
  fallback_reason: string | null;
  suggested_actions?: TutorToolAction[];
}

export interface QuizQuestion {
  id: string;
  topic: string;
  /** PDF page the explanation restates. */
  page: number;
  prompt: string;
  options: string[];
  answer_index: number;
  explanation: string;
  hint?: string | null;
  origin?: 'verified-fixture' | 'generated-ulr' | 'generated-local' | null;
}

export interface Quiz {
  /** Empty when there is no quiz for the chapter. */
  questions: QuizQuestion[];
  verified?: boolean | null;
  source_label?: string | null;
}

export interface QuizAttempt {
  /** Generated on the device, so retried uploads are stored once. */
  id: string;
  chapter_id: number;
  question_id: string;
  chosen_index: number;
  correct: boolean;
  answered_at: string;
}

export interface SyncResult {
  accepted: string[];
  rejected: { id: string; reason: string }[];
}

export type DiagramNodeKind =
  | 'battery'
  | 'cell'
  | 'resistor'
  | 'ammeter'
  | 'voltmeter'
  | 'wire'
  | 'junction'
  | 'switch'
  | 'bulb'
  | 'lens'
  | 'mirror'
  | 'ray'
  | 'axis'
  | 'point'
  | 'process'
  | 'decision'
  | 'start_end'
  | 'block'
  | 'node'
  | 'arrow'
  | 'organ'
  | 'structure'
  | 'legend'
  | 'label'
  | 'unknown'
  | 'other';

export type VerificationState =
  | 'model-proposed'
  | 'ocr-checked'
  | 'teacher-verified'
  | 'cached-verified'
  | 'local-vision'
  | 'cloud-openrouter';

export type DiagramDomain =
  | 'circuit'
  | 'optics'
  | 'graph'
  | 'flowchart'
  | 'block'
  | 'process'
  | 'network'
  | 'chart'
  | 'biological'
  | 'technical'
  | 'other';

export type DiagramOrigin =
  | 'preverified'
  | 'model-proposed'
  | 'ocr-checked'
  | 'teacher-verified'
  | 'cached-verified'
  | 'local-vision'
  | 'cloud-openrouter';

export type DiagramAnalysisStatus =
  | 'queued'
  | 'rendering_page'
  | 'detecting_diagram'
  | 'extracting_labels'
  | 'running_local_vision'
  | 'building_relationships'
  | 'validating_results'
  | 'complete'
  | 'partial'
  | 'needs_review'
  | 'model_unavailable'
  | 'ocr_unavailable'
  | 'failed';

export type EvidenceBasis =
  'directly_observed' | 'geometric_pixel' | 'model_inferred' | 'uncertain';

export type RelationshipVerificationStatus =
  'teacher_verified' | 'visually_verified' | 'geometric_supported' | 'model_inferred' | 'uncertain';

export interface DiagramBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface DiagramOcrToken {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  confidence: number;
  line_index: number;
  source?: 'tesseract' | 'pdf-text';
}

export interface DiagramOcrResult {
  engine: string;
  status: 'ok' | 'empty' | 'unavailable' | 'failed';
  mean_confidence: number;
  raw_text: string;
  tokens: DiagramOcrToken[];
  error?: string | null;
}

export interface DiagramExplanation {
  purpose: string;
  how_it_works: string;
  directional_flow?: string | null;
  narrative: string;
  working_steps?: string[];
  important_observations?: string[];
  uncertainties: string[];
  missing_info: string[];
}

export interface DiagramNode {
  id: string;
  kind: DiagramNodeKind;
  /** Spoken and listed. */
  label: string;
  /** Drawn on the diagram; empty for parts drawn without text (junction dots). */
  label_short: string;
  /** Position on a 0–100 square canvas; y grows downwards. */
  x: number;
  y: number;
  /** False when nobody has checked the extracted label; DiagramVoice speaks a warning. */
  verified: boolean;
  page: number;
  detail: string;
  ocr_text?: string | null;
  confidence?: number | null;
  verification_state?: VerificationState | null;
  bbox?: DiagramBox | null;
  symbol?: string | null;
  uncertain?: boolean;
  evidence_basis?: EvidenceBasis | null;
}

export interface DiagramEdge {
  id: string;
  source: string;
  target: string;
  /** Bend points of the wire. */
  via: [number, number][];
  connection_type?: string | null;
  direction?: string | null;
  confidence?: number | null;
  verified?: boolean;
  verification_state?: VerificationState | null;
  evidence_basis?: EvidenceBasis | null;
  evidence_details?: string[];
  verification_status?: RelationshipVerificationStatus | null;
  description?: string | null;
}

export interface Diagram {
  id: string;
  title: string;
  page: number;
  summary: string;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  domain?: DiagramDomain;
  origin?: DiagramOrigin;
  status?: DiagramAnalysisStatus;
  source_type?: 'pdf' | 'docx' | 'image';
  section_label?: string | null;
  bbox?: DiagramBox | null;
  crop_url?: string | null;
  crop_hash?: string | null;
  detection_method?: string | null;
  detection_confidence?: number | null;
  needs_review?: boolean;
  ocr?: DiagramOcrResult | null;
  explanation?: DiagramExplanation | null;
  visible_title?: string | null;
  visible_labels?: string[];
  uncertainties?: string[];
  missing_info?: string[];
  model_id?: string | null;
  pipeline_version?: string | null;
  cached?: boolean;
  analyzed_at?: string | null;
  processing_ms?: number | null;
  error_code?: string | null;
  error_message?: string | null;
  analysis_job_id?: string | null;
}

export interface DiagramSet {
  extractor: ProviderStatus;
  diagrams: Diagram[];
}

export interface DiagramAnalysisJob {
  job_id: string;
  chapter_id: number;
  doc_sha256: string;
  diagram_id: string;
  page: number;
  crop_hash?: string | null;
  status: DiagramAnalysisStatus;
  stage_detail: string;
  cached: boolean;
  error_code?: string | null;
  error_message?: string | null;
  processing_ms?: number | null;
  partial_diagram?: Diagram | null;
  diagram?: Diagram | null;
  created_at: string;
  updated_at: string;
}

export interface DiagramRuntimeHealth {
  runtime_available: boolean;
  runtime_name: string;
  model_name: string;
  model_available: boolean;
  ocr_available: boolean;
  ocr_engine: string;
  device: string;
  last_success_at?: string | null;
  queued_jobs: number;
  running_jobs: number;
  pipeline_version: string;
  detail?: string | null;
  cloud_configured?: boolean;
  cloud_provider?: string;
  cloud_model?: string;
}

export type CloudHealthStatus =
  | 'ready'
  | 'not_configured'
  | 'model_unavailable'
  | 'internet_unavailable'
  | 'rate_limited'
  | 'auth_failed'
  | 'service_error';

export interface CloudDiagramHealth {
  status: CloudHealthStatus;
  ready: boolean;
  provider: string;
  model_id: string;
  model_name: string;
  model_license: string;
  usage_note: string;
  message: string;
  admin_instructions?: string | null;
  rate_limit_remaining?: string | null;
  rate_limit_reset?: string | null;
  checked_at?: string | null;
}

export interface AnalyzeDiagramsRequest {
  page?: number | null;
  diagram_id?: string | null;
  force?: boolean;
  preload_next?: boolean;
  use_cloud?: boolean;
  use_opensource_cloud?: boolean;
  cloud_base_url?: string | null;
  cloud_model?: string | null;
}

export interface DiagramAskRequest {
  question: string;
  use_cloud?: boolean;
}

export interface DiagramAskResponse {
  answer: string;
  uncertainties: string[];
  model_id: string;
  origin: 'cloud-free' | 'local-vision' | 'deterministic-fallback';
  rate_limit_remaining?: string | null;
}

// ---------- Teacher server ----------

export interface TeacherHealth {
  lan_host: string;
  /** Port students use (the student app), for join links and the QR code. */
  student_port: number;
  pin_set: boolean;
  speech?: ProviderStatus | null;
  environment?: AppEnvironment;
}

export interface AudioChunkResponse {
  lines: TranscriptLine[];
  retained: boolean;
}

export interface AuthStatus {
  pin_set: boolean;
  logged_in: boolean;
  /** Sent on every write as X-CSRF-Token; only present when logged in. */
  csrf_token: string | null;
}

export interface ReviewItem {
  chapter_id: number;
  chapter_title: string;
  diagram_id: string;
  diagram_title: string;
  node_id: string;
  label: string;
  label_short: string;
  page: number;
  detail: string;
  item_kind?: 'node' | 'edge';
  edge_id?: string | null;
  connection_type?: string | null;
  confidence?: number | null;
  ocr_text?: string | null;
  reason?: string | null;
}

export interface TopicInsight {
  topic: string;
  answers: number;
  correct: number;
}

/** Aggregate only: answers from every device together, never per student. */
export interface ChapterInsights {
  chapter_id: number;
  chapter_title: string;
  answers: number;
  topics: TopicInsight[];
}

export interface Overview {
  chapters: number;
  classes_held: number;
  answers: number;
  correct: number;
  live: SessionSummary | null;
  recent: ChapterSummary[];
}

export interface TeacherChapterQuiz {
  chapter_id: number;
  questions: QuizQuestion[];
  origin: string;
  verified: boolean;
}

/** AI notes from a recording (Spec2 §0.3). Each point cites the transcript lines behind it. */
export type NoteKind = 'key_point' | 'definition' | 'formula' | 'example' | 'question' | 'action';

export interface NotePoint {
  kind: NoteKind;
  text: string;
  source_line_seqs: number[];
}

export interface LessonNotes {
  title: string;
  sections: { heading: string; points: NotePoint[] }[];
}

export interface SavedNotes {
  id: number;
  owner_kind: 'teacher' | 'student';
  session_id: number | null;
  chapter_id: number | null;
  created_at: string;
  model: string;
  notes: LessonNotes;
  dropped_points: number;
}

export interface RecordingOptions {
  allowed: boolean;
  whisper: boolean;
  notes: boolean;
}

/** Experimental sign view (Spec2 §0.4). Machine-generated; never an interpretation. */
export type SignLanguage = 'isl' | 'asl';

export interface SignToken {
  gloss: string;
  /** No verified clip: show the word letter by letter. */
  fingerspell: boolean;
  clip_url?: string | null;
}

export interface SignGlossResponse {
  language: SignLanguage;
  tokens: SignToken[];
  glossed_by: 'local-model' | 'word-order';
}

export interface SignOptions {
  default_language: SignLanguage;
  model: boolean;
}

export interface SignClip {
  id: number;
  language: SignLanguage;
  gloss: string;
  url: string;
  verified_at: string;
}

/** Optional cloud model settings (teacher console). The key itself is never returned. */
export type CloudFeature = 'translation' | 'notes';

export interface CloudStatus {
  configured: boolean;
  key_last4: string | null;
  model: string | null;
  enabled: Record<CloudFeature, boolean>;
  label: string;
  log: { feature: string; enabled: boolean; by: string; at: number }[];
}

/** A PDF page or DOCX section as it looks, with regions and detected diagrams. */
export interface PageRegion {
  kind: 'sentence' | 'diagram';
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  text: string;
  diagram_id?: string | null;
  status?: DiagramAnalysisStatus | null;
  needs_review?: boolean;
}

export interface PageLayout {
  number: number;
  width: number;
  height: number;
  regions: PageRegion[];
  kind?: 'pdf' | 'docx' | 'image';
  section_label?: string | null;
  paragraphs?: string[];
  tables?: string[][][];
  diagrams?: Diagram[];
}

/** Central navbar voice command routing + profile-aware adaptive sensory tuning. */
export interface PageAnchorInfo {
  id: string;
  href: string;
  kind: 'heading' | 'section' | 'diagram' | 'control' | 'landmark';
  label: string;
  y_pct?: number;
  scroll_y?: number;
  in_view?: boolean;
}

export interface PageControlInfo {
  id: string;
  kind: 'button' | 'link' | 'radio' | 'checkbox' | 'summary' | 'tab';
  label: string;
  state?: string;
  in_view?: boolean;
  y_pct?: number;
  scroll_y?: number;
  href?: string;
}

export interface PageHeadingInfo {
  id: string;
  level?: number;
  text: string;
  in_view?: boolean;
  y_pct?: number;
  scroll_y?: number;
  href?: string;
}

export interface VoicePageContext {
  url: string;
  page_title?: string;
  scroll_pct?: number;
  doc_height?: number;
  headings?: PageHeadingInfo[];
  controls?: PageControlInfo[];
  anchors?: PageAnchorInfo[];
  visible_text?: string;
}

export type VoiceActionKind =
  'navigate' | 'click_control' | 'scroll' | 'answer' | 'adjust_setting' | 'none';

export interface VoiceNavigateRequest {
  transcript: string;
  current_path?: string;
  pathways?: string[];
  page_context?: VoicePageContext;
}

export interface VoiceNavigateResponse {
  transcript: string;
  action?: VoiceActionKind;
  resolved: boolean;
  route?: string | null;
  title: string;
  reason: string;
  confidence: number;
  origin: 'local-ai' | 'deterministic-fallback';
  setting_patch?: Record<string, string | number | boolean> | null;
  target_control_id?: string | null;
  scroll_direction?: 'down' | 'up' | 'top' | 'bottom' | null;
  scroll_heading_id?: string | null;
  scroll_element_id?: string | null;
  scroll_pct_target?: number | null;
  scroll_href?: string | null;
  answer_text?: string | null;
  speak?: boolean;
}

export type AdaptiveProperty = 'text' | 'highlight' | 'contrast';
export type SensoryLevel = 1 | 2 | 3 | 4 | 5;

export interface AdaptiveHistoryItem {
  property: AdaptiveProperty;
  level: SensoryLevel;
  rating: SensoryLevel;
  applied_level: SensoryLevel;
}

export interface AdaptiveTuneRequest {
  property: AdaptiveProperty;
  current_level: SensoryLevel;
  rating: SensoryLevel;
  pathways?: string[];
  preferred_direction?: -1 | 1 | null;
  history?: AdaptiveHistoryItem[];
}

export interface AdaptiveTuneResponse {
  property: AdaptiveProperty;
  new_level: SensoryLevel;
  direction: -1 | 1;
  settled: boolean;
  reason: string;
  origin: 'local-ai' | 'profile-rule';
}
