import type { Diagram, DiagramAnalysisStatus } from '@saha/shared';

const BROKEN_STATUSES = new Set<DiagramAnalysisStatus>([
  'failed',
  'model_unavailable',
  'ocr_unavailable',
]);

const IN_PROGRESS_STATUSES = new Set<DiagramAnalysisStatus>([
  'queued',
  'rendering_page',
  'detecting_diagram',
  'extracting_labels',
  'running_local_vision',
  'building_relationships',
  'validating_results',
]);

const GENERIC_EMPTY_SUMMARY_RE =
  /^(analyzing diagram|waiting to analyze|queued|detailed connectivity could not be verified)/i;

/**
 * Returns true only for diagrams with clean, working visual analysis (never failed, broken,
 * error-coded, unanalyzed stub placeholders, or empty non-informative entries).
 */
export function isWorkingDiagram(diagram: Diagram): boolean {
  const status = diagram.status ?? 'complete';
  if (BROKEN_STATUSES.has(status) || IN_PROGRESS_STATUSES.has(status)) {
    return false;
  }
  if (diagram.error_code) {
    return false;
  }
  const hasNodes = diagram.nodes.length > 0;
  const purpose = diagram.explanation?.purpose.trim() ?? '';
  const summary = diagram.summary.trim();
  const hasRealSummary = summary.length >= 12 && !GENERIC_EMPTY_SUMMARY_RE.test(summary);
  const hasRealPurpose = purpose.length >= 12;

  if (!hasNodes && !hasRealSummary && !hasRealPurpose) {
    return false;
  }
  // Real extracted document diagrams should only appear inline once an actual visual crop URL or
  // structural node set exists.
  if (diagram.origin !== 'preverified' && diagram.origin !== 'teacher-verified') {
    if (!diagram.crop_url && !hasNodes) {
      return false;
    }
  }
  return true;
}

export function workingDiagrams(diagrams: readonly Diagram[] | undefined | null): Diagram[] {
  if (!diagrams || diagrams.length === 0) return [];
  return diagrams.filter(isWorkingDiagram);
}
