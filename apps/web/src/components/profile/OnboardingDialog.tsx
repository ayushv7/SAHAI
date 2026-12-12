import { useEffect, useId, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { M3Button } from '../../design-system/material3/components';
import type { PathwayId } from '../../lib/pathways';
import { useAnnouncer } from '../../stores/announcer';
import { useProfile } from '../../stores/settings';
import { PathwayPicker } from './PathwayPicker';

/** First visit: "How do you learn best?" Skippable; the answer is editable later in Profile. */
export function OnboardingDialog() {
  const id = useId();
  const onboarded = useProfile((s) => s.onboarded);
  const saved = useProfile((s) => s.pathways);
  const update = useProfile((s) => s.update);
  const announce = useAnnouncer((s) => s.announce);
  const dialog = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState<PathwayId[]>(saved);
  // Never stand between a student and a live class (QR links land on /classroom/…).
  const { pathname } = useLocation();
  const blocked = pathname.startsWith('/classroom');

  useEffect(() => {
    if (!onboarded && !blocked && !dialog.current?.open) dialog.current?.showModal();
  }, [onboarded, blocked]);

  if (onboarded || blocked) return null;

  const finish = (pathways: PathwayId[]) => {
    update({ pathways, onboarded: true });
    dialog.current?.close();
    announce(
      pathways.length
        ? `Saved. ${pathways.length} pathway${pathways.length === 1 ? '' : 's'} on.`
        : 'Skipped. You can choose pathways any time in Profile.',
    );
  };

  return (
    <dialog
      ref={dialog}
      className="settings-dialog onboarding"
      aria-labelledby={`${id}-title`}
      onCancel={(e) => {
        e.preventDefault();
        finish(saved);
      }}
    >
      <h2 id={`${id}-title`}>How do you learn best?</h2>
      <PathwayPicker value={choice} onChange={setChoice} legend="Choose your pathways" />
      <div className="button-row">
        <M3Button
          variant="filled"
          onClick={() => {
            finish(choice);
          }}
        >
          {choice.length ? 'Save and continue' : 'Continue'}
        </M3Button>
        <M3Button
          variant="tonal"
          onClick={() => {
            finish(saved);
          }}
        >
          Skip for now
        </M3Button>
      </div>
    </dialog>
  );
}
