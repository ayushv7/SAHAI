import type { SessionSummary } from '@saha/shared';
import { api } from './api';
import { useAsync } from './useAsync';
import { usePolling } from './usePolling';
import { useConnectivity } from '../stores/network';

/** The class live right now on the school server, if any; checked every 10 seconds. */
export function useLiveClass(): SessionSummary | undefined {
  const { server } = useConnectivity();
  const { state, refresh } = useAsync(
    (signal) => (server ? api.sessions('live', signal) : Promise.resolve([])),
    `live-class-${String(server)}`,
  );
  usePolling(refresh, 10_000, server);
  return state.status === 'success' ? state.data[0] : undefined;
}
