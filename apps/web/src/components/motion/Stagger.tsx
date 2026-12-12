import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { DURATION, STAGGER_S } from '../../lib/motion';

const list = { shown: { transition: { staggerChildren: STAGGER_S } } };
const item = {
  hidden: { opacity: 0, y: 8 },
  shown: { opacity: 1, y: 0, transition: { duration: DURATION.md / 1000 } },
};

/** A list whose items enter one after another, 40 ms apart. */
export function StaggerList({
  children,
  className,
  ordered = false,
  label,
}: {
  children: ReactNode;
  className?: string;
  ordered?: boolean;
  label?: string;
}) {
  const Tag = ordered ? motion.ol : motion.ul;
  return (
    <Tag className={className} aria-label={label} variants={list} initial="hidden" animate="shown">
      {children}
    </Tag>
  );
}

export function StaggerItem({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.li className={className} variants={item}>
      {children}
    </motion.li>
  );
}
