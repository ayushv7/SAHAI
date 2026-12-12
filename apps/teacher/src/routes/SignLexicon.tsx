import { useId, useState, type SubmitEvent } from 'react';
import type { SignLanguage } from '@saha/shared';
import { api, errorMessage } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { PageHeader } from '../components/PageHeader';
import { Empty, ErrorState, Loading } from '../components/Status';

/**
 * Teacher-verified clips for the experimental sign view. Uploading a clip for a gloss is the
 * teacher's check that it shows that sign; everything else is fingerspelled.
 */
export function SignLexicon() {
  const id = useId();
  const [language, setLanguage] = useState<SignLanguage>('isl');
  const { state, reload } = useAsync(
    (signal) => api.signClips(language, signal),
    `lexicon-${language}`,
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const clip = form.get('clip');
    const raw = form.get('gloss');
    const gloss = typeof raw === 'string' ? raw.trim() : '';
    setError(null);
    setSaved(null);
    if (!gloss || !(clip instanceof File) || clip.size === 0) {
      setError('Enter a gloss and choose an MP4 or WebM clip.');
      return;
    }
    const target = event.currentTarget;
    api.addSignClip(language, gloss, clip).then(
      (added) => {
        setSaved(`Saved ${added.gloss}.`);
        target.reset();
        reload();
      },
      (cause: unknown) => {
        setError(errorMessage(cause));
      },
    );
  };

  return (
    <>
      <PageHeader title="Sign lexicon" eyebrow="Experimental sign view">
        <p className="lede">
          The student sign view is machine-generated and may be inaccurate. Clips you add here are
          the only signs it plays; any other word is fingerspelled. Use clips recorded by a
          qualified signer, and only where your school has the right to use them.
        </p>
      </PageHeader>
      <div className="field">
        <label htmlFor={`${id}-lang`}>Sign language</label>
        <select
          id={`${id}-lang`}
          value={language}
          onChange={(e) => {
            setLanguage(e.target.value === 'asl' ? 'asl' : 'isl');
          }}
        >
          <option value="isl">Indian Sign Language (ISL)</option>
          <option value="asl">American Sign Language (ASL)</option>
        </select>
      </div>
      <form className="form" onSubmit={onSubmit} noValidate>
        <h2>Add a clip</h2>
        <div className="field">
          <label htmlFor={`${id}-gloss`}>Gloss</label>
          <p className="field__hint" id={`${id}-gloss-hint`}>
            Upper-case word for the sign, e.g. CURRENT or OHM-LAW.
          </p>
          <input id={`${id}-gloss`} name="gloss" aria-describedby={`${id}-gloss-hint`} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-clip`}>Clip (MP4 or WebM)</label>
          <input
            id={`${id}-clip`}
            name="clip"
            type="file"
            accept=".mp4,.webm,video/mp4,video/webm"
          />
        </div>
        {error && (
          <p className="field__error" role="alert">
            {error}
          </p>
        )}
        <p role="status">{saved}</p>
        <button type="submit" className="button">
          Save clip
        </button>
      </form>
      <section aria-labelledby={`${id}-list`}>
        <h2 id={`${id}-list`}>Verified clips</h2>
        {state.status === 'loading' && <Loading label="Loading clips…" />}
        {state.status === 'error' && (
          <ErrorState title="Could not load clips." error={state.error} onRetry={reload} />
        )}
        {state.status === 'success' &&
          (state.data.length === 0 ? (
            <Empty title="No clips yet. Every word is fingerspelled." />
          ) : (
            <ul className="record-list">
              {state.data.map((clip) => (
                <li key={clip.id}>
                  <strong>{clip.gloss}</strong>
                  <button
                    type="button"
                    className="button button--secondary"
                    onClick={() => {
                      api.deleteSignClip(clip.id).then(reload, (cause: unknown) => {
                        setError(errorMessage(cause));
                      });
                    }}
                  >
                    Remove<span className="visually-hidden"> {clip.gloss}</span>
                  </button>
                </li>
              ))}
            </ul>
          ))}
      </section>
    </>
  );
}
