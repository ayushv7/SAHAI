import { create } from 'zustand';
import type { Citation } from '@saha/shared';

interface CitationStore {
  /** The citation shown in the split source view, if any. */
  open: Citation | null;
  /** The chip that opened it; focus returns there on close. */
  opener: HTMLElement | null;
  show: (citation: Citation, opener: HTMLElement) => void;
  close: (options?: { restoreFocus?: boolean }) => void;
}

export const useCitation = create<CitationStore>()((set, get) => ({
  open: null,
  opener: null,
  show: (citation, opener) => {
    set({ open: citation, opener });
  },
  close: ({ restoreFocus = true } = {}) => {
    const { opener } = get();
    set({ open: null, opener: null });
    if (restoreFocus) opener?.focus();
  },
}));
