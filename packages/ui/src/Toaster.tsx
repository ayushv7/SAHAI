import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { DURATION, SPRING } from './motion';
import { useToasts } from './toast';

/** Toasts slide in from the bottom-right (fade only when motion is reduced). */
export function Toaster() {
  const toasts = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);
  return (
    <div className="toaster" role="status" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            className="toast"
            initial={{ opacity: 0, x: 24, y: 12 }}
            animate={{
              opacity: 1,
              x: 0,
              y: 0,
              transition: { x: SPRING, y: SPRING, opacity: { duration: DURATION.sm / 1000 } },
            }}
            exit={{ opacity: 0, x: 24, transition: { duration: DURATION.sm / 1000 } }}
          >
            <span>{t.message}</span>
            <button
              type="button"
              className="toast__close"
              aria-label="Dismiss"
              onClick={() => {
                dismiss(t.id);
              }}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
