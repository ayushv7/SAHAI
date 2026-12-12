import { create } from 'zustand';

export interface Toast {
  id: number;
  message: string;
}

interface ToastStore {
  toasts: Toast[];
  show: (message: string) => void;
  dismiss: (id: number) => void;
}

const LIFETIME_MS = 5000;
let nextId = 1;

/** Short confirmations, bottom-right. Each is announced once through a polite live region. */
export const useToasts = create<ToastStore>()((set, get) => ({
  toasts: [],
  show: (message) => {
    const id = nextId++;
    set({ toasts: [...get().toasts.slice(-2), { id, message }] });
    window.setTimeout(() => {
      get().dismiss(id);
    }, LIFETIME_MS);
  },
  dismiss: (id) => {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
}));
