import { useId, useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, PanelLeftClose, PanelLeftOpen, UserRound } from 'lucide-react';
import { listChapters } from '../../lib/offline/chapters';
import { DURATION, SPRING } from '../../lib/motion';
import { useMotionLevel } from '../../lib/motion/useMotionLevel';
import { pathwayById } from '../../lib/pathways';
import { useAsync } from '../../lib/useAsync';
import { useLiveClass } from '../../lib/useLiveClass';
import { useProfile } from '../../stores/settings';
import { useUi } from '../../stores/ui';
import { AdaptiveIcon, NavRouteIcon } from '../../theme/M3Icons';
import { SIDEBAR_ITEMS } from './navItems';

function SubjectTree({ collapsed }: { collapsed: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const { state } = useAsync((signal) => listChapters(signal), 'sidebar-chapters');
  const level = useMotionLevel();
  if (collapsed || state.status !== 'success' || state.data.chapters.length === 0) return null;
  const bySubject = Map.groupBy(state.data.chapters, (c) => c.subject);
  return (
    <>
      <button
        type="button"
        className="sidebar__expand"
        aria-expanded={open}
        aria-controls={`${id}-tree`}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <AdaptiveIcon
          name="chevronDown"
          Lucide={ChevronDown}
          size={16}
          className={open ? 'chevron chevron--open' : 'chevron'}
        />
        Subjects and chapters
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ul
            id={`${id}-tree`}
            className="sidebar__tree"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: level === 'off' ? 0 : DURATION.md / 1000 }}
          >
            {[...bySubject].map(([subject, chapters]) => (
              <li key={subject}>
                <span className="sidebar__subject">{subject}</span>
                <ul>
                  {chapters.map((c) => (
                    <li key={c.id}>
                      <NavLink to={`/learn/${c.id}`}>{c.title}</NavLink>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </>
  );
}

function ProfileCard({ collapsed }: { collapsed: boolean }) {
  const pathways = useProfile((s) => s.pathways);
  const openSheet = useUi((s) => s.setProfileSheetOpen);
  const setDrawerOpen = useUi((s) => s.setDrawerOpen);
  const summary = pathways.length
    ? pathways.map((p) => pathwayById(p)?.label ?? p).join(', ')
    : 'No pathways chosen';
  return (
    <button
      type="button"
      className="profile-card"
      aria-haspopup="dialog"
      onClick={() => {
        setDrawerOpen(false);
        openSheet(true);
      }}
    >
      <span className="profile-card__icon" aria-hidden="true">
        <AdaptiveIcon name="person" Lucide={UserRound} size={20} />
      </span>
      <span className={collapsed ? 'visually-hidden' : 'profile-card__text'}>
        <strong>Your profile</strong>
        <span className="profile-card__summary">{summary}</span>
      </span>
    </button>
  );
}

/** Student navigation: a 264px sidebar that folds to a 72px icon rail (a drawer below 1024px). */
export function Sidebar({ variant }: { variant: 'rail' | 'drawer' }) {
  const collapsedSetting = useUi((s) => s.railCollapsed);
  const setCollapsed = useUi((s) => s.setRailCollapsed);
  const setDrawerOpen = useUi((s) => s.setDrawerOpen);
  const collapsed = variant === 'rail' && collapsedSetting;
  const live = useLiveClass();
  const level = useMotionLevel();
  const { pathname } = useLocation();

  return (
    <motion.div
      className={collapsed ? 'sidebar sidebar--collapsed' : 'sidebar'}
      initial={false}
      animate={{ width: variant === 'drawer' ? 288 : collapsed ? 72 : 264 }}
      transition={level === 'off' ? { duration: 0 } : SPRING}
    >
      <div className="sidebar__brand">
        <NavLink to="/" className="wordmark">
          <span aria-hidden={collapsed}>{collapsed ? 'S' : 'SAHA'}</span>
          {collapsed && <span className="visually-hidden">SAHA home</span>}
        </NavLink>
        {variant === 'rail' && (
          <button
            type="button"
            className="icon-button"
            aria-pressed={collapsed}
            aria-label={collapsed ? 'Expand the sidebar' : 'Collapse the sidebar'}
            onClick={() => {
              setCollapsed(!collapsed);
            }}
          >
            {collapsed ? (
              <AdaptiveIcon name="panelOpen" Lucide={PanelLeftOpen} size={20} />
            ) : (
              <AdaptiveIcon name="panelClose" Lucide={PanelLeftClose} size={20} />
            )}
          </button>
        )}
      </div>
      <nav aria-label="Main" className="sidebar__nav">
        <ul>
          {SIDEBAR_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end ?? false}
                className="sidebar__link"
                {...(collapsed ? { title: label } : {})}
                onClick={() => {
                  if (variant === 'drawer') setDrawerOpen(false);
                }}
              >
                <span className="sidebar__icon" aria-hidden="true">
                  <NavRouteIcon to={to} Lucide={Icon} size={20} />
                  {to === '/classroom' && live && <span className="live-dot" />}
                </span>
                <motion.span
                  className={collapsed ? 'visually-hidden' : 'sidebar__label'}
                  initial={false}
                  animate={{ opacity: collapsed ? 0 : 1 }}
                  transition={{ duration: level === 'off' ? 0 : DURATION.sm / 1000 }}
                >
                  {label}
                  {to === '/classroom' && live && (
                    <span className="visually-hidden"> (a class is live)</span>
                  )}
                </motion.span>
              </NavLink>
              {to === '/learn' && pathname.startsWith('/learn') && (
                <SubjectTree collapsed={collapsed} />
              )}
            </li>
          ))}
        </ul>
      </nav>
      <div className="sidebar__footer">
        <ProfileCard collapsed={collapsed} />
      </div>
    </motion.div>
  );
}
