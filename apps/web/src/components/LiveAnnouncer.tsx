import { useAnnouncer } from '../stores/announcer';

/** The site-wide polite live region; call useAnnouncer().announce() to speak to screen readers. */
export function LiveAnnouncer() {
  const message = useAnnouncer((s) => s.message);
  const id = useAnnouncer((s) => s.id);
  return (
    <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
      <span key={id}>{message}</span>
    </div>
  );
}
