import { useId } from 'react';
import { Link } from 'react-router';
import { motion } from 'motion/react';
import { DURATION } from '../../lib/motion';
import type { TopicMastery } from '../../lib/quiz/mastery';
import { reviseNext } from '../../lib/quiz/mastery';

const RADIUS = 20;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function Ring({ m }: { m: TopicMastery }) {
  return (
    <li className="ring">
      <svg viewBox="0 0 48 48" width="48" height="48" aria-hidden="true">
        <circle className="ring__track" cx="24" cy="24" r={RADIUS} />
        <motion.circle
          className="ring__fill"
          cx="24"
          cy="24"
          r={RADIUS}
          strokeDasharray={CIRCUMFERENCE}
          initial={{ strokeDashoffset: CIRCUMFERENCE }}
          animate={{ strokeDashoffset: CIRCUMFERENCE * (1 - m.mastery) }}
          transition={{ duration: DURATION.lg / 1000 }}
          transform="rotate(-90 24 24)"
        />
        <text x="24" y="28" textAnchor="middle" className="ring__text">
          {m.correct}/{m.total}
        </text>
      </svg>
      <span className="ring__label">
        {m.topic}
        <span className="visually-hidden">
          : {m.correct} of {m.total} correct
        </span>
      </span>
    </li>
  );
}

interface MasteryRingsProps {
  mastery: TopicMastery[];
  chapterId: number;
}

/** Topic mastery as rings, with the topic to revise next. */
export function MasteryRings({ mastery, chapterId }: MasteryRingsProps) {
  const id = useId();
  const next = reviseNext(mastery);
  const started = mastery.some((m) => m.answered > 0);
  return (
    <div className="mastery">
      <ul className="rings" aria-labelledby={`${id}-label`}>
        {mastery.map((m) => (
          <Ring key={m.topic} m={m} />
        ))}
      </ul>
      <p className="visually-hidden" id={`${id}-label`}>
        Topic mastery
      </p>
      {next ? (
        <div className="revise">
          <p>
            <strong>Revise next:</strong> {next.topic}
            {started && next.answered > next.correct ? ' (you missed a question here)' : ''}. It is
            on page {next.page}.
          </p>
          <Link
            className="button button--secondary button--compact"
            to={`/learn/${chapterId}/quiz?topic=${encodeURIComponent(next.topic)}`}
          >
            Practise {next.topic}
          </Link>
        </div>
      ) : (
        <p>
          <strong>Every topic mastered.</strong> Take the quiz again any time to keep it fresh.
        </p>
      )}
    </div>
  );
}
