import { motion } from 'motion/react';
import { DURATION, SPRING } from '../../lib/motion';
import { PATHWAYS, type PathwayId } from '../../lib/pathways';

interface PathwayCardsProps {
  value: PathwayId[];
  onToggle: (id: PathwayId) => void;
}

/** The five pathways as selectable cards: choosing one draws a check and lifts the card. */
export function PathwayCards({ value, onToggle }: PathwayCardsProps) {
  return (
    <fieldset className="pathway-cards">
      <legend>Pathways</legend>
      {PATHWAYS.map((p) => {
        const on = value.includes(p.id);
        return (
          <motion.label
            key={p.id}
            className={on ? 'pathway-card pathway-card--on' : 'pathway-card'}
            animate={{ y: on ? -2 : 0 }}
            transition={SPRING}
          >
            <input
              type="checkbox"
              className="visually-hidden"
              checked={on}
              onChange={() => {
                onToggle(p.id);
              }}
            />
            <svg className="pathway-card__check" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="11" />
              <motion.path
                d="M6.5 12.5l3.5 3.5 7.5-8"
                initial={false}
                animate={{ pathLength: on ? 1 : 0, opacity: on ? 1 : 0 }}
                transition={{ duration: DURATION.md / 1000 }}
              />
            </svg>
            <span className="pathway-card__label">{p.label}</span>
            <span className="pathway-option__condition">{p.condition}</span>
          </motion.label>
        );
      })}
    </fieldset>
  );
}
