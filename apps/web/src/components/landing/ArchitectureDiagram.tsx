import { useId, useState } from 'react';
import { reducedMotion } from '../../lib/motion';

interface Link {
  id: string;
  d: string;
  cloud?: boolean;
}

const LINKS: Link[] = [
  { id: 'teacher', d: 'M150 230 H300' },
  { id: 'phone-1', d: 'M420 230 C 480 230, 500 140, 560 140' },
  { id: 'phone-2', d: 'M420 230 H560' },
  { id: 'phone-3', d: 'M420 230 C 480 230, 500 320, 560 320' },
  { id: 'cloud', d: 'M360 200 V95', cloud: true },
];

function Box({
  x,
  y,
  w,
  title,
  note,
}: {
  x: number;
  y: number;
  w: number;
  title: string;
  note: string;
}) {
  return (
    <g className="arch__box">
      <rect x={x} y={y} width={w} height={60} rx={7} />
      <text x={x + w / 2} y={y + 26} className="arch__title">
        {title}
      </text>
      <text x={x + w / 2} y={y + 45} className="arch__note">
        {note}
      </text>
    </g>
  );
}

/** How SAHA's traffic flows: everything on the school LAN; the cloud link is optional. */
export function ArchitectureDiagram() {
  const id = useId();
  const [internetDown, setInternetDown] = useState(false);
  const reduce = reducedMotion();

  return (
    <figure className="arch" aria-labelledby={`${id}-caption`}>
      <div className="arch__controls">
        <button
          type="button"
          className="chip chip--mode"
          aria-pressed={internetDown}
          onClick={() => {
            setInternetDown(!internetDown);
          }}
        >
          Internet down
        </button>
        <p className="arch__status" role="status">
          {internetDown
            ? 'Internet cut. Captions, lessons, the tutor and quizzes keep running on the school network.'
            : 'Captions and lessons travel over the school network. The internet link is optional.'}
        </p>
      </div>
      <svg
        viewBox="0 0 720 380"
        className={internetDown ? 'arch__svg arch__svg--down' : 'arch__svg'}
        aria-hidden="true"
        focusable="false"
      >
        {LINKS.map((link) => (
          <path
            key={link.id}
            id={`${id}-${link.id}`}
            d={link.d}
            className={link.cloud ? 'arch__link arch__link--cloud' : 'arch__link'}
          />
        ))}
        {!reduce &&
          LINKS.filter((l) => !(l.cloud && internetDown)).map((link, i) => (
            <circle
              key={link.id}
              r={6}
              className={link.cloud ? 'arch__packet arch__packet--cloud' : 'arch__packet'}
            >
              <animateMotion dur={`${2.2 + i * 0.35}s`} repeatCount="indefinite" rotate="auto">
                <mpath href={`#${id}-${link.id}`} />
              </animateMotion>
            </circle>
          ))}
        {internetDown && (
          <g className="arch__cut">
            <line x1={345} y1={132} x2={375} y2={162} />
            <line x1={375} y1={132} x2={345} y2={162} />
          </g>
        )}
        <Box x={260} y={35} w={200} title="Cloud (optional)" note="Not used in this build" />
        <Box x={20} y={200} w={130} title="Teacher" note="Laptop or phone" />
        <Box x={300} y={200} w={120} title="School server" note="SAHA, on the LAN" />
        <Box x={560} y={110} w={140} title="Student phone" note="Captions" />
        <Box x={560} y={200} w={140} title="Student tablet" note="Lessons, quiz" />
        <Box x={560} y={290} w={140} title="Lab computer" note="Tutor, diagrams" />
      </svg>
      <figcaption id={`${id}-caption`}>
        <strong>How it works.</strong> The teacher’s device and every student device talk only to
        the school server over the local network, so a class keeps running when the internet goes
        down. Online features would use the cloud link; this build does not need it.
      </figcaption>
    </figure>
  );
}
