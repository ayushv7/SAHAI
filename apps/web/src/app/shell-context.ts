import type { HealthResponse } from '@saha/shared';
import { useOutletContext } from 'react-router';
import type { AsyncState } from '../lib/useAsync';

export interface ShellContext {
  health: AsyncState<HealthResponse>;
}

export function useShell(): ShellContext {
  return useOutletContext<ShellContext>();
}
