import type { ChapterSummary } from '@saha/shared';
import { StaggerItem, StaggerList } from './motion/Stagger';
import { useId, type ReactNode } from 'react';
import { formatDateTime } from '../lib/format';

interface ChapterListProps {
  chapters: ChapterSummary[];
  renderAction: (chapter: ChapterSummary) => ReactNode;
}

/** Chapters grouped by subject, in upload order. */
/** Render inside a section with an h2: subjects are h3s. */
export function ChapterList({ chapters, renderAction }: ChapterListProps) {
  const idPrefix = useId();
  const bySubject = Map.groupBy(chapters, (c) => c.subject);
  return (
    <div>
      {[...bySubject].map(([subject, items], index) => (
        <section key={subject} aria-labelledby={`${idPrefix}-${index}`}>
          <h3 id={`${idPrefix}-${index}`}>{subject}</h3>
          <StaggerList className="record-list">
            {items.map((chapter) => (
              <StaggerItem key={chapter.id}>
                <div>
                  <strong>{chapter.title}</strong>
                  <div className="record-list__meta">
                    Uploaded {formatDateTime(chapter.created_at)}
                  </div>
                </div>
                {renderAction(chapter)}
              </StaggerItem>
            ))}
          </StaggerList>
        </section>
      ))}
    </div>
  );
}
