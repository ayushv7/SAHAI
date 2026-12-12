import { useId, useState } from 'react';
import { Link, useOutletContext } from 'react-router';
import type { SessionSummary } from '@saha/shared';
import { SpeechBadge, speechOriginOf } from '@saha/ui/SpeechBadge';
import type { ShellContext } from '../../app/shell-context';
import { useSupports } from '../../lib/alo/useSupports';
import { useSettings } from '../../stores/settings';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import { keyTermsFrom } from '../../lib/keyTerms';
import { loadChapterBundle, type LoadedBundle } from '../../lib/offline/chapters';
import { useAsync } from '../../lib/useAsync';
import { useCaptions } from '../../lib/useCaptions';
import { useIdParam } from '../../lib/params';
import { CaptionDisplay, type CaptionConfig } from '../../components/CaptionDisplay';
import { SignView } from '../../components/sign/SignView';
import { IslSlot } from '../../components/IslSlot';
import { PageHeader } from '../../components/PageHeader';
import { ErrorState, Loading, Notice } from '../../components/Status';
import { WhyThisIsOn } from '../../components/profile/WhyThisIsOn';
import { M3Button, M3Checkbox } from '../../design-system/material3/components';
import { NotFound } from '../NotFound';

function SharedFiles({ bundle }: { bundle: LoadedBundle }) {
  const id = useId();
  const { chapter, diagrams } = bundle;
  return (
    <section className="section" aria-labelledby={`${id}-files`}>
      <h2 id={`${id}-files`}>Shared by your teacher</h2>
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
        <li>
          <Link to={`/learn/${chapter.id}#lesson`}>Chapter text, ready for your screen reader</Link>
        </li>
        {diagrams.diagrams.map((d) => (
          <li key={d.id}>
            <Link to={`/learn/${chapter.id}/diagram/${d.id}`}>DiagramVoice: {d.title}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Live({ session, bundle }: { session: SessionSummary; bundle: LoadedBundle | null }) {
  const id = useId();
  const shell = useOutletContext<ShellContext | null>();
  const speechProvider =
    shell?.health.status === 'success'
      ? shell.health.data.providers.find((p) => p.kind === 'speech')
      : undefined;
  const captions = useCaptions(session.id);
  const supports = useSupports('classroom');
  const overrides = useSettings((s) => s.overrides);
  const update = useSettings((s) => s.update);
  const [announce, setAnnounce] = useState(true);
  const config: CaptionConfig = {
    large: supports.on('large-captions'),
    zoom: supports.on('caption-zoom'),
    primary: supports.on('captions-primary'),
    questionAlert: supports.on('question-alert'),
    chunked: supports.on('chunked-lines'),
    keyTerms: supports.on('key-terms') && bundle ? keyTermsFrom(bundle.quiz.questions) : null,
    oneLine: supports.on('one-line'),
  };

  return (
    <>
      <PageHeader title={session.chapter_title} eyebrow={`Live class · ${session.subject}`} />
      <SpeechBadge origin={speechOriginOf(speechProvider)} />
      <div className={config.primary ? 'classroom-live classroom-live--primary' : 'classroom-live'}>
        <div>
          <CaptionDisplay captions={captions} announce={announce} config={config} />
          <div className="choice-list">
            <M3Checkbox
              id={`${id}-announce`}
              checked={announce}
              label="Read each new line to my screen reader"
              onChange={setAnnounce}
            />
          </div>
          {captions.connection === 'ended' && (
            <Notice title="The class has ended.">
              <p>
                The full transcript is in the chapter.{' '}
                <Link to={`/learn/${session.chapter_id}`}>Open {session.chapter_title}</Link>
              </p>
            </Notice>
          )}
          <M3Button
            variant="tonal"
            aria-pressed={supports.on('sign-view')}
            onClick={() => {
              update({ overrides: { ...overrides, 'sign-view': !supports.on('sign-view') } });
            }}
          >
            {supports.on('sign-view') ? 'Hide' : 'Show'} sign view (experimental, ISL)
          </M3Button>
          <WhyThisIsOn supports={supports.inContext} />
        </div>
        <aside aria-label="Class materials">
          {supports.on('sign-view') && (
            <SignView lines={captions.lines} ended={captions.connection === 'ended'} />
          )}
          {supports.on('isl-slot') && <IslSlot />}
          {bundle && <SharedFiles bundle={bundle} />}
        </aside>
      </div>
    </>
  );
}

export function LiveCaptions() {
  const sessionId = useIdParam('sessionId');
  const { state, reload } = useAsync(
    async (signal) => {
      if (!sessionId) throw new Error('Bad id');
      const session = await api.session(sessionId, signal);
      // The chapter adds shared files and key terms; captions work without it.
      const bundle = await loadChapterBundle(session.chapter_id, signal).catch(() => null);
      return { session, bundle };
    },
    `session-${String(sessionId)}`,
  );
  if (sessionId === null) return <NotFound />;
  if (state.status === 'loading') return <Loading label="Joining the class…" />;
  if (state.status === 'error') {
    return <ErrorState title="Could not join this class." error={state.error} onRetry={reload} />;
  }
  return <Live session={state.data.session} bundle={state.data.bundle} />;
}
