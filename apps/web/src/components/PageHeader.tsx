import { useEffect, ViewTransition, type ReactNode } from 'react';

/** Shares a view-transition name with a Home card, so the card morphs into this header. */
function MaybeShared({
  name,
  children,
}: {
  name: 'classroom' | 'learn' | undefined;
  children: ReactNode;
}) {
  if (!name) return children;
  return (
    <ViewTransition name={`card-${name}`} share="morph" default="none">
      {children}
    </ViewTransition>
  );
}

interface PageHeaderProps {
  /** Plain text: used for the document title and, unless `heading` is given, the h1. */
  title: string;
  /** Richer h1 content with the same words as `title`. */
  heading?: ReactNode;
  /** Shared-element name: a Home card with the same name morphs into this header. */
  transitionName?: 'classroom' | 'learn';
  eyebrow?: string;
  children?: ReactNode;
}

/** Page <h1>; also sets the document title. The shell moves focus here after navigation. */
export function PageHeader({ title, heading, eyebrow, children, transitionName }: PageHeaderProps) {
  useEffect(() => {
    document.title = `${title} · SAHA`;
  }, [title]);

  return (
    <MaybeShared name={transitionName}>
      <header className="page-header">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 tabIndex={-1}>{heading ?? title}</h1>
        {children}
      </header>
    </MaybeShared>
  );
}
