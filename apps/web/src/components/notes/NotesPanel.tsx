import { useId } from 'react';
import type { NoteKind, SavedNotes } from '@saha/shared';
import { ApiRequestError, api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { ErrorState, Loading } from '../Status';

const KIND_LABEL: Record<NoteKind, string> = {
  key_point: 'Key point',
  definition: 'Definition',
  formula: 'Formula',
  example: 'Example',
  question: 'Question to review',
  action: 'To do',
};

/** Notes as Markdown, for download. */
export function notesMarkdown(saved: SavedNotes): string {
  const lines = [
    `# ${saved.notes.title}`,
    '',
    '_AI notes from the recording — check against the transcript._',
  ];
  for (const section of saved.notes.sections) {
    lines.push('', `## ${section.heading}`, '');
    for (const p of section.points) {
      lines.push(`- **${KIND_LABEL[p.kind]}:** ${p.text} (lines ${p.source_line_seqs.join(', ')})`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function NotesView({ saved }: { saved: SavedNotes }) {
  const href = `data:text/markdown;charset=utf-8,${encodeURIComponent(notesMarkdown(saved))}`;
  return (
    <article className="notes">
      <h3>{saved.notes.title}</h3>
      <p className="field__hint">
        AI notes from the recording — check against the transcript.{' '}
        {saved.model.startsWith('grok:')
          ? 'Made by Cloud · online (Groq).'
          : `Made by ${saved.owner_kind === 'teacher' ? 'your teacher’s' : 'your'} school server’s local model.`}
        {saved.dropped_points > 0 &&
          ` ${saved.dropped_points} point(s) were left out because the transcript did not support them.`}
      </p>
      {saved.notes.sections.map((section) => (
        <section key={section.heading}>
          <h4>{section.heading}</h4>
          <ul>
            {section.points.map((p) => (
              <li key={`${p.kind}-${p.text}`}>
                <strong>{KIND_LABEL[p.kind]}:</strong> {p.text}{' '}
                <span className="record-list__meta">
                  (transcript line{p.source_line_seqs.length > 1 ? 's' : ''}{' '}
                  {p.source_line_seqs.join(', ')})
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <a href={href} download={`${saved.notes.title}.md`}>
        Download notes as Markdown
      </a>
    </article>
  );
}

/** AI notes made from recordings of this chapter; nothing is shown when there are none. */
export function NotesPanel({ chapterId }: { chapterId: number }) {
  const id = useId();
  const { state, reload } = useAsync(
    (signal) => api.chapterNotes(chapterId, signal),
    `notes-${chapterId}`,
  );
  if (state.status === 'success' && state.data.length === 0) return null;
  // Offline, notes simply are not shown; the chapter itself still works from the device.
  if (state.status === 'error' && state.error instanceof ApiRequestError && state.error.offline)
    return null;
  return (
    <section className="section" aria-labelledby={`${id}-notes`}>
      <h2 id={`${id}-notes`}>Notes from recordings</h2>
      {state.status === 'loading' && <Loading label="Loading notes…" />}
      {state.status === 'error' && (
        <ErrorState title="Could not load notes." error={state.error} onRetry={reload} />
      )}
      {state.status === 'success' &&
        state.data.map((saved) => <NotesView key={saved.id} saved={saved} />)}
    </section>
  );
}
