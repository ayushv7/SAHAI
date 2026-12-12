import { useId } from 'react';
import { Link } from 'react-router';
import type { Diagram, DiagramSet } from '@saha/shared';
import { workingDiagrams } from './diagramQuality';

function diagramStateNote(diagram: Diagram): string {
  if (diagram.cached) return 'cached';
  switch (diagram.status) {
    case 'queued':
      return 'waiting';
    case 'rendering_page':
    case 'detecting_diagram':
    case 'extracting_labels':
    case 'running_local_vision':
    case 'building_relationships':
    case 'validating_results':
      return 'analyzing locally';
    case 'model_unavailable':
      return 'model unavailable';
    case 'ocr_unavailable':
      return 'OCR unavailable';
    case 'failed':
      return 'failed';
    case 'partial':
      return 'partial';
    case 'needs_review':
      return 'needs verification';
    default:
      return diagram.needs_review ? 'verify' : 'ready';
  }
}

/** Links to document reader & DiagramVoice for each diagram, keeping lesson usable on failure. */
export function DiagramsPanel({
  chapterId,
  set,
  error = null,
  onRetry,
}: {
  chapterId: number;
  set: DiagramSet;
  error?: string | null;
  onRetry?: () => void;
}) {
  const id = useId();
  const readyDiagrams = workingDiagrams(set.diagrams);
  if (!error && readyDiagrams.length === 0) return null;
  return (
    <section className="section" id="diagrams" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Diagrams</h2>
      {error && (
        <div role="status">
          <p className="field__error">
            {readyDiagrams.length > 0
              ? `Could not refresh diagrams from the server (${error}). Showing verified diagrams saved on this device.`
              : `Diagrams could not be loaded right now (${error}). The rest of the chapter is still available.`}
          </p>
          {onRetry && (
            <p>
              <button
                type="button"
                className="button button--secondary button--compact"
                onClick={onRetry}
              >
                Retry diagrams
              </button>
            </p>
          )}
        </div>
      )}
      {readyDiagrams.length > 0 && (
        <>
          <p>
            Clean working diagrams appear inline between lesson passages, or open one below with
            DiagramVoice.
          </p>
          <ul className="record-list">
            {readyDiagrams.map((d) => (
              <li key={d.id}>
                <span>
                  {d.title}
                  <span className="record-list__meta">
                    {' '}
                    · {d.source_type === 'docx' ? 'section' : 'page'} {d.page} ·{' '}
                    {diagramStateNote(d)}
                  </span>
                </span>
                {d.nodes.length > 0 ? (
                  <Link
                    className="button button--secondary button--compact"
                    to={`/learn/${chapterId}/diagram/${d.id}`}
                  >
                    Explore<span className="visually-hidden"> {d.title}</span>
                  </Link>
                ) : (
                  <Link
                    className="button button--secondary button--compact"
                    to={`/learn/${chapterId}/pages#diagram-${d.id}`}
                  >
                    Open in reader<span className="visually-hidden"> {d.title}</span>
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
