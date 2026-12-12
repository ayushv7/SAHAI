import type { ReactNode } from 'react';
import { Inbox, type LucideIcon } from 'lucide-react';
import { errorMessage } from '../lib/api';

export function Loading({ label }: { label: string }) {
  return (
    <div className="status status--loading" role="status">
      <p>{label}</p>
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
