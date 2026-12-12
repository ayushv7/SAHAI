import { useEffect, useRef, type ReactNode } from 'react';
import { Inbox, type LucideIcon } from 'lucide-react';
import { errorMessage } from '../lib/api';
import { useMotionLevel } from '../lib/motion/useMotionLevel';

/** Loading: still skeleton lines when motion is Full (no shimmer), plain text otherwise. */
export function Loading({ label }: { label: string }) {
  const level = useMotionLevel();
  return (
    <div className="status status--loading" role="status">
      <p className={level === 'full' ? 'visually-hidden' : undefined}>{label}</p>
      {level === 'full' && (
        <div className="skeleton" aria-hidden="true">
          <span className="skeleton__line skeleton__line--wide" />
          <span className="skeleton__line" />
          <span className="skeleton__line skeleton__line--short" />
        </div>
      )}
    </div>
  );
}

export function Empty({
  title,
  children,
  icon: Icon = Inbox,
}: {
  title: string;
  children?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="status status--empty">
      <Icon size={28} aria-hidden="true" className="status__icon" />
      <div>
        <p className="status__title">{title}</p>
        {children}
      </div>
    </div>
  );
}

export function ErrorState({
  title,
  error,
  onRetry,
}: {
  title: string;
  error: unknown;
  onRetry?: () => void;
}) {
  return (
    <div className="status status--error" role="alert">
      <p className="status__title">{title}</p>
      <p>{errorMessage(error)}</p>
      {onRetry && (
        <button type="button" className="button button--secondary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Notice({
  title,
  children,
  focusOnMount = false,
}: {
  title: string;
  children?: ReactNode;
  /** Take focus when shown, e.g. when it replaces the control the user just pressed. */
  focusOnMount?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusOnMount) ref.current?.focus();
  }, [focusOnMount]);
  return (
    <div className="status status--success" role="status" ref={ref} tabIndex={-1}>
      <p className="status__title">{title}</p>
      {children}
    </div>
  );
}
