import type { ProviderStatus } from '@saha/shared';

export type SpeechOrigin = 'scripted' | 'local-whisper' | 'browser-online';

const SPEECH_ORIGINS: Record<SpeechOrigin, { label: string; detail: string; badgeClass: string }> =
  {
    scripted: {
      label: 'Scripted demo',
      detail: 'Pre-written lecture script played on the school server.',
      badgeClass: 'badge badge--simulated',
    },
    'local-whisper': {
      label: 'Local Whisper',
      detail: 'Transcribed on the school server without internet.',
      badgeClass: 'badge badge--live',
    },
    'browser-online': {
      label: 'Browser online',
      detail: 'Transcribed by the browser’s online speech service.',
      badgeClass: 'badge badge--origin',
    },
  };

export function speechOriginOf(provider?: ProviderStatus | null): SpeechOrigin {
  if (!provider || provider.simulated) return 'scripted';
  if (provider.name === 'Browser online') return 'browser-online';
  return 'local-whisper';
}

/** Shows which speech recognition source produces live classroom captions. */
export function SpeechBadge({
  origin,
  showDetail = true,
}: {
  origin: SpeechOrigin;
  showDetail?: boolean;
}) {
  const { label, detail, badgeClass } = SPEECH_ORIGINS[origin];
  return (
    <p className="origin">
      <span className={badgeClass}>{label}</span>
      {showDetail && (
        <>
          {' '}
          <span className="origin__detail">{detail}</span>
        </>
      )}
    </p>
  );
}
