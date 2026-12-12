import { useId } from 'react';
import { Link } from 'react-router';
import { listChapters } from '../../lib/offline/chapters';
import { useAsync } from '../../lib/useAsync';
import { ChapterList } from '../../components/ChapterList';
import { PageHeader } from '../../components/PageHeader';
import { Empty, ErrorState, Loading } from '../../components/Status';

/** Self-Learning: subjects, then chapters. Offline, the chapters saved on this device. */
export function StudentHome() {
  const id = useId();
  const { state, reload } = useAsync((signal) => listChapters(signal), 'learn-chapters');

  return (
    <>
      <PageHeader title="Self-Learning" eyebrow="Learn" transitionName="learn">
        <p className="lede">
          Pick a subject and a chapter. Everything here works without internet.
        </p>
        <p>
          <Link to="/learn/documents">My documents</Link>: upload your own notes, pages and photos.
        </p>
      </PageHeader>
      {state.status === 'loading' && <Loading label="Loading chapters…" />}
      {state.status === 'error' && (
        <ErrorState title="Could not load chapters." error={state.error} onRetry={reload} />
      )}
      {state.status === 'success' && (
        <section aria-labelledby={`${id}-chapters`}>
          <h2 id={`${id}-chapters`}>
            {state.data.from === 'device'
              ? 'Chapters saved on this device'
              : 'Subjects and chapters'}
          </h2>
          {state.data.chapters.length === 0 ? (
            <Empty
              title={
                state.data.from === 'device'
                  ? 'No chapters saved on this device.'
                  : 'No chapters yet.'
              }
            >
              <p>
                {state.data.from === 'device'
                  ? 'Chapters you open while connected are saved here for offline use.'
                  : 'Your teacher has not uploaded any chapters.'}
              </p>
            </Empty>
          ) : (
            <ChapterList
              chapters={state.data.chapters}
              renderAction={(chapter) => (
                <Link to={`/learn/${chapter.id}`}>
                  Open<span className="visually-hidden"> {chapter.title}</span>
                </Link>
              )}
            />
          )}
        </section>
      )}
    </>
  );
}
