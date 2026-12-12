import { create } from 'zustand';
import type { SupportId } from '../lib/alo';

/** Where the learner's next on/off choice is kept (Learner Adaptation Profile levels). */
export type OverrideLevel = 'saved' | 'lesson' | 'session';

interface SessionStore {
  /** Temporary choices: never persisted, gone on reload. They win over every other level. */
  overrides: Partial<Record<SupportId, boolean>>;
  level: OverrideLevel;
  setLevel: (level: OverrideLevel) => void;
  setOverrides: (overrides: Partial<Record<SupportId, boolean>>) => void;
}

export const useSession = create<SessionStore>()((set) => ({
  overrides: {},
  level: 'saved',
  setLevel: (level) => {
    set({ level });
  },
  setOverrides: (overrides) => {
    set({ overrides });
  },
}));
