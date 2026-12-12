import { create } from 'zustand';

interface AnnouncerStore {
  message: string;
  /** Bumps on every call so the same text is announced again. */
  id: number;
  announce: (message: string) => void;
}

export const useAnnouncer = create<AnnouncerStore>()((set) => ({
  message: '',
  id: 0,
  announce: (message) => {
    set(({ id }) => ({ message, id: id + 1 }));
  },
}));
