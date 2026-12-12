import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface UiStore {
  /** Desktop sidebar shown as a 72px icon rail. Saved on this device. */
  railCollapsed: boolean;
  /** Below 1024px the sidebar is a drawer. */
  drawerOpen: boolean;
  profileSheetOpen: boolean;
  setRailCollapsed: (collapsed: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
  setProfileSheetOpen: (open: boolean) => void;
}

export const useUi = create<UiStore>()(
  persist(
    (set) => ({
      railCollapsed: false,
      drawerOpen: false,
      profileSheetOpen: false,
      setRailCollapsed: (railCollapsed) => {
        set({ railCollapsed });
      },
      setDrawerOpen: (drawerOpen) => {
        set({ drawerOpen });
      },
      setProfileSheetOpen: (profileSheetOpen) => {
        set({ profileSheetOpen });
      },
    }),
    { name: 'saha.ui', version: 1, partialize: ({ railCollapsed }) => ({ railCollapsed }) },
  ),
);
