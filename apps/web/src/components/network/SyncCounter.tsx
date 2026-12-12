import { useEffect, useRef } from 'react';
import { useSync } from '../../lib/offline/sync';
import { useConnectivity } from '../../stores/network';
import { useToasts } from '../../stores/toast';

/** Quiz answers waiting to reach the school server; counts down as each one is sent. */
export function SyncCounter() {
  const pending = useSync((s) => s.pending);
  const syncing = useSync((s) => s.syncing);
  const { server } = useConnectivity();
  const toast = useToasts((s) => s.show);
  // Only a backlog built up while the server was unreachable is worth announcing when it clears;
  // answers that sync straight away would talk over the quiz feedback.
  const backlog = useRef(false);
  useEffect(() => {
    if (pending > 0 && !server) backlog.current = true;
    if (pending === 0 && !syncing && backlog.current) {
      backlog.current = false;
      toast('All quiz answers are synced with the school server.');
    }
  }, [pending, syncing, server, toast]);

  if (pending === 0 && !syncing) return null;
  const noun = pending === 1 ? 'answer' : 'answers';
  return (
    <p className={syncing ? 'sync sync--active' : 'sync'}>
      <span key={pending} className="sync__count">
        {pending}
      </span>{' '}
      {syncing ? `${noun} syncing…` : server ? `${noun} to sync` : `${noun} waiting to sync`}
    </p>
  );
}
