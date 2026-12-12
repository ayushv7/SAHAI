import type { ButtonHTMLAttributes, Ref } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Loader2 } from 'lucide-react';
import { DURATION } from '../../lib/motion';

export type ButtonState = 'idle' | 'loading' | 'done';

interface LoadingButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  state: ButtonState;
  loadingLabel: string;
  doneLabel: string;
  ref?: Ref<HTMLButtonElement>;
}

/** A button that morphs: label → spinner while working → a check that draws in when done. */
export function LoadingButton({
  state,
  loadingLabel,
  doneLabel,
  children,
  className = 'button',
  ref,
  ...rest
}: LoadingButtonProps) {
  return (
    <button ref={ref} className={className} aria-disabled={state === 'loading'} {...rest}>
      {/* A steady accessible name; the animated label below is visual only. */}
      <span className="visually-hidden">
        {state === 'loading' ? loadingLabel : state === 'done' ? doneLabel : children}
      </span>
      <AnimatePresence mode="wait" initial={false}>
        {state === 'loading' ? (
          <motion.span
            key="loading"
            aria-hidden="true"
            className="button__state"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <Loader2 size={18} aria-hidden="true" className="spinner" />
            {loadingLabel}
          </motion.span>
        ) : state === 'done' ? (
          <motion.span
            key="done"
            aria-hidden="true"
            className="button__state"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              aria-hidden="true"
              className="button__check"
            >
              <motion.path
                d="M5 12.5l4.5 4.5L19 7.5"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: DURATION.md / 1000 }}
              />
            </svg>
            {doneLabel}
          </motion.span>
        ) : (
          <motion.span
            key="idle"
            aria-hidden="true"
            className="button__state"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            {children}
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  );
}
