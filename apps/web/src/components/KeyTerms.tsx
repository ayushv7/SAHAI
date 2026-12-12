import { markTerms } from '../lib/keyTerms';

/** Text with key terms marked; plain text when there are no terms. */
export function KeyTerms({ text, terms }: { text: string; terms: readonly string[] | null }) {
  if (!terms) return <>{text}</>;
  return (
    <>
      {markTerms(text, terms).map((s, i) =>
        s.term ? (
          <mark key={i} className="key-term">
            {s.text}
          </mark>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  );
}
