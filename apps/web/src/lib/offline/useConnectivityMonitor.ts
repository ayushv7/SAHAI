import { useEffect } from 'react';
import { api } from '../api';
import { connectivity, useConnectivity, useNetwork } from '../../stores/network';
import { refreshPending, syncNow } from './sync';
import { reducedMotion } from '../motion';

const PING_MS = 10_000;
/** Faster re-checks while the server is unreachable, so syncing resumes soon after it returns. */
const RETRY_PING_MS = 3_000;
const SYNC_MS = 15_000;

/** Tracks the real network, re-checks the school server, and syncs when it is reachable. */
export function useConnectivityMonitor(): void {
  const setBrowserOnline = useNetwork((s) => s.setBrowserOnline);
  const demo = useNetwork((s) => s.demo);
  const browserOnline = useNetwork((s) => s.browserOnline);
  const serverReachable = useNetwork((s) => s.serverReachable);
  const { server } = useConnectivity();

  useEffect(() => {
    const update = () => {
      setBrowserOnline(navigator.onLine);
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, [setBrowserOnline]);

  // Ping the server (api marks it reachable or not) unless there is no network to try. Runs
  // again at once when the device reconnects or the demo switch changes.
  useEffect(() => {
    if (demo === 'offline' || !browserOnline) return;
    const ping = () => {
      api.health().catch(() => undefined);
    };
    ping();
    const id = window.setInterval(ping, serverReachable ? PING_MS : RETRY_PING_MS);
    return () => {
      window.clearInterval(id);
    };
  }, [demo, browserOnline, serverReachable]);

  useEffect(() => {
    void refreshPending();
  }, []);

  // Drain the queue when the server comes back, and keep retrying while it is up.
  useEffect(() => {
    if (!server) return;
    const reduce = reducedMotion();
    void syncNow(reduce ? 0 : 350);
    const id = window.setInterval(() => {
      if (connectivity(useNetwork.getState()).server) void syncNow();
    }, SYNC_MS);
    return () => {
      window.clearInterval(id);
    };
  }, [server]);
}
