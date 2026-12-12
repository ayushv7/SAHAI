import { useEffect, useId, useRef } from 'react';
import { Link, useParams } from 'react-router';
import type { Diagram } from '@saha/shared';
import { api } from '../../lib/api';
import { loadChapterBundle, type LoadedBundle } from '../../lib/offline/chapters';
import { useAsync } from '../../lib/useAsync';
import { useIdParam } from '../../lib/params';
import { useCitation } from '../../stores/citation';
import { PageHeader } from '../../components/PageHeader';
import { Empty, ErrorState, Loading } from '../../components/Status';
import { DiagramVoice } from '../../components/diagram/DiagramVoice';
import { DocumentDiagramCard } from '../../components/diagram/DocumentDiagramCard';
import { SourcePane } from '../../components/tutor/SourcePane';
import { useSupports } from '../../lib/alo/useSupports';
import { NotFound } from '../NotFound';

function Explorer({
  bundle,
  diagram,
  onReload,
}: {
  bundle: LoadedBundle;
  diagram: Diagram;
  onReload: () => void;
}) {
  const id = useId();
  const { chapter, diagrams } = bundle;
  const citation = useCitation((s) => s.open);
  const closeCitation = useCitation((s) => s.close);
  const heading = useRef<HTMLHeadingElement>(null);
  const supports = useSupports('chapter');

  useEffect(
    () => () => {
      closeCitation({ restoreFocus: false });
    },
    [closeCitation],
  );

  const provenanceDescription = diagram.cached
    ? `Cached analysis from page ${diagram.page}${diagram.model_id ? ` (${diagram.model_id})` : ''}. `
    : diagram.origin === 'cached-verified'
      ? `Cached verified graph from page ${diagram.page} (available offline). `
      : diagram.origin === 'teacher-verified'
        ? `Teacher-verified graph of page ${diagram.page}. `
        : diagram.origin === 'local-vision'
          ? `Local AI (${diagram.model_id ?? 'vision'}) + OCR analysis of page ${diagram.page}. `
          : diagram.origin === 'ocr-checked'
            ? `OCR-checked graph of page ${diagram.page}. `
            : diagram.origin === 'model-proposed'
              ? `Model-proposed graph of page ${diagram.page}. `
              : `This circuit comes from a pre-verified graph of page ${diagram.page}, not read from the PDF image. `;

  return (
    <>
      <PageHeader title={diagram.title} eyebrow={`DiagramVoice · ${chapter.title}`}>
        <p className="tutor__label">
          {diagrams.extractor.simulated ? (
            <>
              <span className="badge badge--simulated">Simulated</span>{' '}
            </>
          ) : (
            <>
              <span className="badge badge--local">{diagrams.extractor.name}</span>{' '}
            </>
          )}
          {diagram.cached && (
            <>
              <span className="badge">Cached</span>{' '}
            </>
          )}
          {provenanceDescription}
          Labels marked “?” have not been checked by a teacher.
        </p>
      </PageHeader>
      <div className={citation ? 'columns columns--split' : 'columns'}>
        <section aria-labelledby={`${id}-explore`}>
          <h2 id={`${id}-explore`} tabIndex={-1} ref={heading}>
            {diagram.domain === 'circuit' || !diagram.domain
              ? 'Explore the circuit'
              : 'Explore the diagram'}
          </h2>
          {diagram.nodes.length > 0 ? (
            <DiagramVoice
              zoomable={supports.on('vision-adapt')}
              diagram={diagram}
              chunks={chapter.chunks}
              onExit={() => heading.current?.focus()}
            />
          ) : (
            <DocumentDiagramCard
              chapterId={chapter.id}
              diagram={diagram}
              onRetry={(diagramId, pageNumber) => {
                void api
                  .analyzeDiagrams(chapter.id, {
                    page: pageNumber,
                    diagram_id: diagramId,
                    force: true,
                    preload_next: false,
                  })
                  .finally(() => {
                    onReload();
                  });
              }}
            />
          )}
          {diagram.nodes.length > 0 && (diagram.crop_url || diagram.ocr || diagram.explanation) && (
            <div className="diagram-page__evidence">
              <DocumentDiagramCard
                chapterId={chapter.id}
                diagram={diagram}
                onRetry={(diagramId, pageNumber) => {
                  void api
                    .analyzeDiagrams(chapter.id, {
                      page: pageNumber,
                      diagram_id: diagramId,
                      force: true,
                      preload_next: false,
                    })
                    .finally(() => {
                      onReload();
                    });
                }}
              />
            </div>
          )}
          <p>
            <Link to={`/learn/${chapter.id}`}>Back to the chapter</Link>
            {' · '}
            <Link to={`/learn/${chapter.id}/pages#diagram-${diagram.id}`}>Open in page reader</Link>
          </p>
        </section>
        {citation && (
          <aside aria-label="Source">
            <SourcePane chapter={chapter} citation={citation} />
          </aside>
        )}
      </div>
    </>
  );
}

export function DiagramPage() {
  const chapterId = useIdParam('chapterId');
  const { diagramId } = useParams();
  const { state, reload } = useAsync(
    (signal) =>
      chapterId ? loadChapterBundle(chapterId, signal) : Promise.reject(new Error('Bad id')),
    `diagram-${String(chapterId)}`,
  );
  if (chapterId === null) return <NotFound />;
  if (state.status === 'loading') return <Loading label="Loading the diagram…" />;
  if (state.status === 'error') {
    return <ErrorState title="Could not load the diagram." error={state.error} onRetry={reload} />;
  }
  const diagram = state.data.diagrams.diagrams.find((d) => d.id === diagramId);
  if (!diagram && state.data.diagramError) {
    return (
      <>
        <ErrorState
          title="Could not load this diagram."
          error={new Error(state.data.diagramError)}
          onRetry={reload}
        />
        <p>
          <Link to={`/learn/${chapterId}`}>Back to the chapter</Link>
        </p>
      </>
    );
  }
  if (!diagram) {
    return (
      <>
        <PageHeader title="Diagram not found" />
        <Empty title="This chapter has no diagram with that address.">
          <p>
            <Link to={`/learn/${chapterId}`}>Back to the chapter</Link>
          </p>
        </Empty>
      </>
    );
  }
  return <Explorer bundle={state.data} diagram={diagram} onReload={reload} />;
}
