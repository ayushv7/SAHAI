import { motion } from 'motion/react';
import { DURATION } from '@saha/ui/motion';

const R = 26;
const C = 2 * Math.PI * R;

/** Upload progress as a ring, with the percentage as text; spins slowly while the server works. */
export function ProgressRing({ fraction, label }: { fraction: number | null; label: string }) {
  const percent = fraction === null ? null : Math.round(fraction * 100);
  return (
    <div className="progress-ring" role="status">
      <svg
        viewBox="0 0 64 64"
        width="72"
        height="72"
        aria-hidden="true"
        className={percent === null ? 'progress-ring__busy' : undefined}
      >
        <circle className="progress-ring__track" cx="32" cy="32" r={R} />
        <motion.circle
          className="progress-ring__fill"
          cx="32"
          cy="32"
          r={R}
          strokeDasharray={C}
          animate={{ strokeDashoffset: C * (1 - (percent ?? 25) / 100) }}
          transition={{ duration: DURATION.sm / 1000 }}
          transform="rotate(-90 32 32)"
        />
      </svg>
      <span className="progress-ring__text">
        {label}
        {percent !== null && ` ${percent}%`}
      </span>
    </div>
  );
}
