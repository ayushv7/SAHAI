import { Link } from 'react-router';
import type { Transcript } from '@saha/shared';
import { formatDateTime, formatOffset } from '../../lib/format';
import { matches } from '../../lib/textSearch';
import { Highlighted } from './Highlighted';

interface TranscriptListProps {
  transcripts: Transcript[];
  query?: string;
  large?: boolean;
}

/** Class transcripts, newest first. */
export function TranscriptList({ transcripts, query = '', large = false }: TranscriptListProps) {
  if (transcripts.length === 0) {
    return <p>Transcripts appear here after your teacher runs a class session.</p>;
  }
  return (
    <>
      {[...transcripts].reverse().map(({ session, lines }) => {
        const shown = lines.filter((line) => matches(line.text, query));
        return (
          <section key={session.id} aria-label={`Class on ${formatDateTime(session.started_at)}`}>
            <h3>
              Class on {formatDateTime(session.started_at)}{' '}
              {session.status === 'live' && <span className="badge badge--live">Live</span>}
            </h3>
            {session.status === 'live' && (
              <p>
                This class is happening now.{' '}
                <Link to={`/classroom/${session.id}`}>Join captions</Link>
              </p>
            )}
            {shown.length === 0 ? (
              <p>{lines.length === 0 ? 'No lines yet.' : 'No lines match your search.'}</p>
            ) : (
              <ol className={large ? 'transcript transcript--large' : 'transcript'}>
                {shown.map((line) => (
                  <li key={line.seq}>
                    <time dateTime={`PT${Math.floor(line.offset_ms / 1000)}S`}>
                      {formatOffset(line.offset_ms)}
                    </time>
                    <span>
                      <Highlighted text={line.text} query={query} />
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        );
      })}
    </>
  );
}
