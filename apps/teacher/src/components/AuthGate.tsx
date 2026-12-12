import { useEffect, useId, useState, type ReactNode, type SubmitEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { api, ApiError, errorMessage, setCsrfToken } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { ErrorState, Loading } from './Status';

const PIN_RULE = /^[0-9]{6,12}$/;

const text = (value: FormDataEntryValue | null) => (typeof value === 'string' ? value : '');

function PinForm({
  firstRun,
  onSignedIn,
}: {
  firstRun: boolean;
  onSignedIn: (csrf: string | null) => void;
}) {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = `${firstRun ? 'Set a teacher PIN' : 'Teacher log in'} · SAHA Teacher`;
  }, [firstRun]);

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const pin = text(form.get('pin'));
    if (!PIN_RULE.test(pin)) {
      setError('The PIN is 6 to 12 digits.');
      return;
    }
    if (firstRun && pin !== text(form.get('confirm'))) {
      setError('The two PINs do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const status = firstRun ? await api.setUp(pin) : await api.logIn(pin);
      onSignedIn(status.csrf_token);
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status === 429 && failure.retryAfter
          ? `Too many attempts. Try again in ${failure.retryAfter} seconds.`
          : errorMessage(failure),
      );
      setBusy(false);
    }
  };

  return (
    <main id="main" className="signin">
      <form className="signin__card" onSubmit={(e) => void onSubmit(e)} noValidate>
        <KeyRound size={32} aria-hidden="true" className="entry__icon" />
        <h1>{firstRun ? 'Set a teacher PIN' : 'Teacher log in'}</h1>
        <p className="field__hint">
          {firstRun
            ? 'This is the first run of the teacher server. Choose a PIN of 6 to 12 digits; everyone who teaches on this server uses it. It can be reset on the server itself.'
            : 'Enter the teacher PIN for this school server.'}
        </p>
        <div className="field">
          <label htmlFor={`${id}-pin`}>PIN</label>
          <input
            id={`${id}-pin`}
            name="pin"
            type="password"
            inputMode="numeric"
            autoComplete={firstRun ? 'new-password' : 'current-password'}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
          />
        </div>
        {firstRun && (
          <div className="field">
            <label htmlFor={`${id}-confirm`}>Type the PIN again</label>
            <input
              id={`${id}-confirm`}
              name="confirm"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
            />
          </div>
        )}
        {error && (
          <p className="field__error" id={`${id}-error`} role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="button" aria-disabled={busy}>
          {firstRun ? 'Set PIN and continue' : 'Log in'}
        </button>
      </form>
    </main>
  );
}

/** Shows the console only to a logged-in teacher; otherwise first-run setup or log in. */
export function AuthGate({ children }: { children: (logOut: () => void) => ReactNode }) {
  const { state, reload } = useAsync((signal) => api.auth(signal), 'auth');
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const restoredCsrf = state.status === 'success' ? state.data.csrf_token : null;

  // An existing login (cookie still valid) comes back with its CSRF token.
  useEffect(() => {
    if (restoredCsrf) setCsrfToken(restoredCsrf);
  }, [restoredCsrf]);

  if (state.status === 'loading') return <Loading label="Checking your login…" />;
  if (state.status === 'error') {
    return (
      <ErrorState title="Cannot reach the teacher server." error={state.error} onRetry={reload} />
    );
  }
  const loggedIn = signedIn ?? state.data.logged_in;
  if (!loggedIn) {
    return (
      <PinForm
        firstRun={!state.data.pin_set}
        onSignedIn={(csrf) => {
          setCsrfToken(csrf);
          setSignedIn(true);
        }}
      />
    );
  }
  return (
    <>
      {children(() => {
        void api.logOut().finally(() => {
          setCsrfToken(null);
          setSignedIn(false);
          reload();
        });
      })}
    </>
  );
}
