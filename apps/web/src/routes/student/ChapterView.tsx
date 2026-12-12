import { useEffect, useId } from 'react';
import { Link, useLocation } from 'react-router';
import type { ChapterDetail } from '@saha/shared';
import { formatBytes, formatDateTime } from '../../lib/format';
import { loadChapterBundle, type LoadedBundle } from '../../lib/offline/chapters';
import { useAsync } from '../../lib/useAsync';
import { useIdParam } from '../../lib/params';
import { usePolling } from '../../lib/usePolling';
import { useSettings } from '../../stores/settings';
import { useSupports } from '../../lib/alo/useSupports';
import { keyTermsFrom } from '../../lib/keyTerms';
import { masterySummary } from '../../lib/quiz/mastery';
import { useAttempts } from '../../lib/quiz/useAttempts';
import { IslSlot } from '../../components/IslSlot';
import { ConceptFlow } from '../../components/lesson/ConceptFlow';
import { Magnifier } from '../../components/lesson/Magnifier';
import { StepsView } from '../../components/lesson/StepsView';
import { WhyThisIsOn } from '../../components/profile/WhyThisIsOn';
import { ResizablePanes } from '../../components/layout/ResizablePanes';
import { useCitation } from '../../stores/citation';
import { useConnectivity } from '../../stores/network';
import { PageHeader } from '../../components/PageHeader';
import { ErrorState, Loading, Notice } from '../../components/Status';
import { CaptionsView } from '../../components/lesson/CaptionsView';
import { ListenView } from '../../components/lesson/ListenView';
import { ModeSwitch } from '../../components/lesson/ModeSwitch';
import { NotesPanel } from '../../components/notes/NotesPanel';
import { ProgressPanel } from '../../components/quiz/ProgressPanel';
import { DiagramsPanel } from '../../components/diagram/DiagramsPanel';
import { SourcePane } from '../../components/tutor/SourcePane';
import { TutorPanel } from '../../components/tutor/TutorPanel';
import { NotFound } from '../NotFound';

function Files({ chapter, offline }: { chapter: ChapterDetail; offline: boolean }) {
  const id = useId();
  const ulr = chapter.ulr_summary;
  const needsPdfCheck = Boolean(
    ulr && (ulr.ocr_pages > 0 || ulr.uncertain_pages.length > 0 || ulr.equation_count > 0),
  );
  return (
    <section className="section" aria-labelledby={`${id}-files`}>
      <h2 id={`${id}-files`}>Files</h2>
      {offline && <p className="field__hint">Files you have downloaded before open offline too.</p>}
      {needsPdfCheck && (
        <p className="field__hint">
          Original PDF kept for comparison
          {ulr?.ocr_pages ? ` (${ulr.ocr_pages} scanned page(s) read via local OCR)` : ''}. Check
          equations and figures against the PDF.
        </p>
      )}
      <ul className="record-list">
        {chapter.files.map((file) => (
          <li key={file.id}>
            <a href={file.url} download={file.filename}>
              {file.filename}
            </a>
            <span className="record-list__meta">
              {file.kind === 'pdf' ? 'PDF' : 'Notes'}, {formatBytes(file.size_bytes)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SavedState({ bundle }: { bundle: LoadedBundle }) {
  return bundle.from === 'device' ? (
    <p className="saved saved--device" role="status">
      Showing the copy saved on this device on {formatDateTime(bundle.savedAt)}.
    </p>
  ) : (
    <p className="saved">Saved on this device for offline use.</p>
  );
}

function Chapter({ bundle, onReload }: { bundle: LoadedBundle; onReload: () => void }) {
  const { chapter, tutor, quiz, diagrams } = bundle;
  const chosenView = useSettings((s) => s.lessonMode);
  const citation = useCitation((s) => s.open);
  const closeCitation = useCitation((s) => s.close);
  const live = chapter.transcripts.find((t) => t.session.status === 'live');
  const { server } = useConnectivity();
  const attempts = useAttempts(chapter.id);
  const ulr = chapter.ulr_summary;
  const supports = useSupports(
    'chapter',
    masterySummary(quiz.questions, attempts),
    chapter.id,
    ulr
      ? { equations: ulr.equation_count, figures: ulr.figure_count, tables: ulr.table_count }
      : null,
  );
  const view = chosenView ?? supports.lessonView;
  const terms = supports.on('key-terms') ? keyTermsFrom(quiz.questions) : null;
  const { hash } = useLocation();

  // Leaving the chapter closes any open source view.
  useEffect(
    () => () => {
      closeCitation({ restoreFocus: false });
    },
    [chapter.id, closeCitation],
  );

  // Deep links from pathway hubs (#lesson, #tutor, #diagrams) land once the chapter has loaded.
  useEffect(() => {
    if (!hash) return;
    const target = document.getElementById(hash.slice(1));
    target?.scrollIntoView({ block: 'start' });
    target?.querySelector<HTMLElement>('h2')?.focus();
  }, [hash]);

  const askTutor = () => {
    document.querySelector<HTMLInputElement>('[data-tutor-input]')?.focus();
  };

  return (
    <>
      <PageHeader title={chapter.title} eyebrow={chapter.subject}>
        <SavedState bundle={bundle} />
        {server &&
          chapter.files.some(
            (f) => f.kind === 'pdf' || f.filename.toLowerCase().endsWith('.docx'),
          ) && (
            <p>
              <Link to={`/learn/${chapter.id}/pages`}>See the pages as printed</Link>, with
              sentences and diagrams analyzed locally.
            </p>
          )}
      </PageHeader>
      {live && server && (
        <Notice title="Your class is live now.">
          <Link className="button" to={`/classroom/${live.session.id}`}>
            Join live captions
          </Link>
        </Notice>
      )}
      <ModeSwitch value={view} />
      <ResizablePanes
        storageKey="saha.panes.chapter"
        defaults={[50, 30, 20]}
        panes={[
          {
            label: 'lesson',
            node: (
              <>
                {citation && <SourcePane chapter={chapter} citation={citation} />}
                {/* Hidden, not unmounted, so read-aloud position and searches survive the source view. */}
                <div hidden={citation !== null} id="lesson">
                  {supports.on('vision-adapt') && (
                    <Magnifier chunks={chapter.chunks} containerId="lesson" />
                  )}
                  {view === 'listen' && (
                    <ListenView
                      chapter={chapter}
                      diagrams={diagrams.diagrams}
                      readAloudOn={supports.on('read-aloud')}
                    />
                  )}
                  {view === 'captions' && (
                    <CaptionsView chapter={chapter} diagrams={diagrams.diagrams} />
                  )}
                  {view === 'concept' && (
                    <ConceptFlow
                      chunks={chapter.chunks}
                      terms={terms}
                      chapterId={chapter.id}
                      diagrams={diagrams.diagrams}
                    />
                  )}
                  {view === 'steps' && (
                    <StepsView
                      chunks={chapter.chunks}
                      checkpoints={supports.on('checkpoints')}
                      terms={terms}
                      onAskTutor={askTutor}
                      diagrams={diagrams.diagrams}
                      chapterId={chapter.id}
                    />
                  )}
                </div>
                <WhyThisIsOn supports={supports.inContext} lessonId={chapter.id} />
              </>
            ),
          },
          {
            label: 'tutor',
            node: (
              <TutorPanel
                chapter={chapter}
                pack={tutor}
                defaultMode={supports.on('simpler-answers') ? 'simpler' : 'standard'}
                voice={supports.on('voice-question')}
                {...(diagrams.diagrams[0]?.id ? { diagramId: diagrams.diagrams[0].id } : {})}
              />
            ),
          },
          {
            label: 'progress and files',
            node: (
              <aside aria-label="Progress, diagrams and files">
                {supports.on('isl-slot') && <IslSlot />}
                <DiagramsPanel
                  chapterId={chapter.id}
                  set={diagrams}
                  error={bundle.diagramError ?? null}
                  onRetry={onReload}
                />
                <NotesPanel chapterId={chapter.id} />
                <ProgressPanel chapterId={chapter.id} quiz={quiz} />
                <Files chapter={chapter} offline={!server} />
              </aside>
            ),
          },
        ]}
      />
    </>
  );
}

export function ChapterView() {
  const chapterId = useIdParam('chapterId');
  const { server } = useConnectivity();
  const { state, reload, refresh } = useAsync(
    (signal) =>
      chapterId ? loadChapterBundle(chapterId, signal) : Promise.reject(new Error('Bad id')),
    `chapter-${String(chapterId)}`,
  );
  // New transcripts show up without a reload while the page is open and the server is up.
  usePolling(refresh, 5000, chapterId !== null && server);
  if (chapterId === null) return <NotFound />;
  if (state.status === 'loading') return <Loading label="Loading chapter…" />;
  if (state.status === 'error') {
    return <ErrorState title="Could not load this chapter." error={state.error} onRetry={reload} />;
  }
  return <Chapter bundle={state.data} onReload={reload} />;
}
