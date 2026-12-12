import { useEffect, type ReactNode } from 'react';

/** Page <h1>; also sets the document title. */
export function PageHeader({
  title,
  eyebrow,
  children,
}: {
  title: string;
  eyebrow?: string;
  children?: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} · SAHA Teacher`;
  }, [title]);
  return (
    <header className="page-header">
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h1 tabIndex={-1}>{title}</h1>
      {children}
    </header>
  );
}
