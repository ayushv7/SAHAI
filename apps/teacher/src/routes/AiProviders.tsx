import { useId, useState } from 'react';
import type { CloudFeature, CloudStatus } from '@saha/shared';
import { api, errorMessage } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { PageHeader } from '../components/PageHeader';
import { ErrorState, Loading } from '../components/Status';

const FEATURES: { id: CloudFeature; label: string }[] = [
  { id: 'translation', label: 'Translate students’ documents (when a student chooses it)' },
  { id: 'notes', label: 'Write class notes (when you choose it)' },
];

/**
 * The optional cloud model (Groq). Local AI stays the default; nothing is sent to the cloud
 * until a feature is turned on here and then chosen for a request. Never set in the student app.
 */
export function AiProviders() {
  const id = useId();
  const { state, reload } = useAsync((signal) => api.cloud(signal), 'cloud');
  const [models, setModels] = useState<string[] | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const current = status ?? (state.status === 'success' ? state.data : null);

  const run = (action: Promise<CloudStatus>) => {
    setError(null);
    action.then(setStatus, (cause: unknown) => {
      setError(errorMessage(cause));
    });
  };

  return (
    <>
      <PageHeader title="AI providers" eyebrow="Settings">
        <p className="lede">
          SAHA uses the school server’s local AI. You can add Groq as an optional cloud model. It is
          off until you turn on a feature below, and a failure is shown, never quietly replaced by
          the other model.
        </p>
      </PageHeader>
      {state.status === 'loading' && <Loading label="Loading AI providers…" />}
      {state.status === 'error' && (
        <ErrorState title="Could not load AI providers." error={state.error} onRetry={reload} />
      )}
      {current && (
        <>
          <form
            className="form"
            onSubmit={(event) => {
              event.preventDefault();
              const raw = new FormData(event.currentTarget).get('key');
              const key = typeof raw === 'string' ? raw.trim() : '';
              if (!key) {
                setError('Paste an Groq API key.');
                return;
              }
              event.currentTarget.reset();
              run(api.setCloudKey(key));
            }}
          >
            <h2>Groq API key</h2>
            <p>
              {current.configured
                ? `A key ending in ${current.key_last4 ?? '????'} is stored, encrypted, on the school server.`
                : 'No key is stored.'}
            </p>
            <div className="field">
              <label htmlFor={`${id}-key`}>New key</label>
              <input id={`${id}-key`} name="key" type="password" autoComplete="off" />
            </div>
            <div className="button-row">
              <button type="submit" className="button">
                Save key
              </button>
              {current.configured && (
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => {
                    run(api.setCloudKey(null));
                  }}
                >
                  Remove key
                </button>
              )}
            </div>
          </form>

          {current.configured && (
            <section aria-labelledby={`${id}-model`}>
              <h2 id={`${id}-model`}>Model</h2>
              <p>{current.model ? `Using ${current.model}.` : 'No model chosen yet.'}</p>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => {
                  setError(null);
                  api.cloudModels().then(setModels, (cause: unknown) => {
                    setError(errorMessage(cause));
                  });
                }}
              >
                Load the current model list
              </button>
              {models && (
                <div className="field">
                  <label htmlFor={`${id}-pick`}>Choose a model</label>
                  <select
                    id={`${id}-pick`}
                    value={current.model ?? ''}
                    onChange={(e) => {
                      run(api.setCloudModel(e.target.value));
                    }}
                  >
                    <option value="" disabled>
                      Choose…
                    </option>
                    {models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </section>
          )}

          <section aria-labelledby={`${id}-features`}>
            <h2 id={`${id}-features`}>Cloud features</h2>
            <div className="status status--warning">
              <p>
                <strong>Before turning anything on:</strong> students’ documents, class transcripts
                or questions will be sent to Groq over the internet. The school is responsible for
                consent, including for students under 18. Outputs are labelled “{current.label}”.
              </p>
              <label className="choice">
                <input
                  type="checkbox"
                  checked={accepted}
                  onChange={(e) => {
                    setAccepted(e.target.checked);
                  }}
                />{' '}
                I understand, and the school has consent
              </label>
            </div>
            {FEATURES.map((f) => (
              <label className="choice" key={f.id}>
                <input
                  type="checkbox"
                  checked={current.enabled[f.id]}
                  disabled={
                    !current.enabled[f.id] && (!accepted || !current.configured || !current.model)
                  }
                  onChange={(e) => {
                    run(api.setCloudFeature(f.id, e.target.checked, accepted));
                  }}
                />{' '}
                {f.label}
              </label>
            ))}
          </section>

          {current.log.length > 0 && (
            <section aria-labelledby={`${id}-log`}>
              <h2 id={`${id}-log`}>Changes</h2>
              <ul className="record-list">
                {current.log
                  .slice(-10)
                  .reverse()
                  .map((entry) => (
                    <li key={`${entry.feature}-${entry.at}`}>
                      {entry.feature} {entry.enabled ? 'turned on' : 'turned off'} by {entry.by}
                      <span className="record-list__meta">
                        {new Date(entry.at * 1000).toLocaleString()}
                      </span>
                    </li>
                  ))}
              </ul>
            </section>
          )}
        </>
      )}
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
