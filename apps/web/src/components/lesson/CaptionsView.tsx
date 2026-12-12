import { useId, useState } from 'react';
import SearchRounded from '@mui/icons-material/SearchRounded';
import type { ChapterDetail, Diagram } from '@saha/shared';
import { M3TextField } from '../../design-system/material3/components';
import { matches } from '../../lib/textSearch';
import { InlineLessonDiagram } from '../diagram/InlineLessonDiagram';
import { workingDiagrams } from '../diagram/diagramQuality';
import { ChapterText } from './ChapterText';
import { TranscriptList } from './TranscriptList';

/** For Deaf and hard-of-hearing students: what was said in class first, large and searchable. */
export function CaptionsView({
  chapter,
  diagrams = [],
}: {
  chapter: ChapterDetail;
  diagrams?: readonly Diagram[];
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const lineCount = chapter.transcripts.reduce((n, t) => n + t.lines.length, 0);
  const matchCount = chapter.transcripts.reduce(
    (n, t) => n + t.lines.filter((l) => matches(l.text, query)).length,
    0,
  );
  const cleanDiagrams = workingDiagrams(diagrams);

  return (
    <>
      <section className="section" aria-labelledby={`${id}-transcripts`}>
        <h2 id={`${id}-transcripts`}>Class transcripts</h2>
        {lineCount > 0 && (
          <div className="section">
            <M3TextField
              id={`${id}-search`}
              label="Search transcripts"
              type="search"
              value={query}
              leadingIcon={<SearchRounded fontSize="small" aria-hidden="true" />}
              hint={
                query.trim()
                  ? `${matchCount} of ${lineCount} lines match.`
                  : `${lineCount} lines in total.`
              }
              onChange={(e) => {
                setQuery(e.target.value);
              }}
            />
          </div>
        )}
        <TranscriptList transcripts={chapter.transcripts} query={query} large />
      </section>
      {chapter.chunks.length === 0 &&
        cleanDiagrams.map((d) => (
          <InlineLessonDiagram key={d.id} diagram={d} chapterId={chapter.id} />
        ))}
      <ChapterText chunks={chapter.chunks} diagrams={cleanDiagrams} chapterId={chapter.id} />
    </>
  );
}
