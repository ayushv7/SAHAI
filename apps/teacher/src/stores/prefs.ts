import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { MotionSetting } from '@saha/ui/motion';
import type { ThemeSetting } from '@saha/ui/theme';

interface Prefs {
  theme: ThemeSetting;
  motion: MotionSetting;
  railCollapsed: boolean;
  update: (patch: Partial<Omit<Prefs, 'update'>>) => void;
}

/** Console preferences, saved on this computer. */
export const usePrefs = create<Prefs>()(
  persist(
    (set) => ({
      theme: 'system',
      motion: 'auto',
      railCollapsed: false,
      update: (patch) => {
        set(patch);
      },
    }),
    { name: 'saha.teacher.prefs', version: 1 },
  ),
);
