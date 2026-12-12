import { useEffect, useRef } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { motion } from 'motion/react';
import {
  BarChart3,
  Cloud,
  FileCheck,
  FileText,
  Hand,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  ScanEye,
  Upload,
} from 'lucide-react';
import { DURATION, SPRING } from '@saha/ui/motion';
import { MotionLevelProvider } from '@saha/ui/MotionLevelProvider';
import { useAppliedTheme, type ThemeSetting } from '@saha/ui/theme';
import { Toaster } from '@saha/ui/Toaster';
import { useMotionLevel } from '../lib/useMotionLevel';
import { usePrefs } from '../stores/prefs';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/upload', label: 'Upload', icon: Upload },
  { to: '/class', label: 'Live class', icon: Radio },
  { to: '/transcripts', label: 'Transcripts', icon: FileText },
  { to: '/diagrams', label: 'Diagram review', icon: ScanEye },
  { to: '/review', label: 'Content review', icon: FileCheck },
  { to: '/insights', label: 'Class insights', icon: BarChart3 },
  { to: '/sign-lexicon', label: 'Sign lexicon', icon: Hand },
  { to: '/ai-providers', label: 'AI providers', icon: Cloud },
];

const THEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function useFocusOnNavigate() {
  const { pathname } = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const frame = requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('main h1')?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [pathname]);
}

/** Teacher console layout: its own sidebar (icon rail when collapsed) and preferences. */
export function Shell({ onLogOut }: { onLogOut: () => void }) {
  const { pathname } = useLocation();
  const level = useMotionLevel();
  const { theme, motion: motionSetting, railCollapsed, update } = usePrefs();
  useAppliedTheme(theme);
  useFocusOnNavigate();

  return (
    <MotionLevelProvider level={level}>
      <div className="app">
        <a className="skip-link" href="#main">
          Skip to main content
        </a>
        <aside className="app__sidebar" aria-label="Sidebar">
          <motion.div
            className={railCollapsed ? 'sidebar sidebar--collapsed' : 'sidebar'}
            initial={false}
            animate={{ width: railCollapsed ? 72 : 264 }}
            transition={level === 'off' ? { duration: 0 } : SPRING}
          >
            <div className="sidebar__brand">
              <span className="wordmark">
                {railCollapsed ? 'S' : 'SAHA'}
                {!railCollapsed && <span className="wordmark__role">Teacher</span>}
              </span>
              <button
                type="button"
                className="icon-button"
                aria-pressed={railCollapsed}
                aria-label={railCollapsed ? 'Expand the sidebar' : 'Collapse the sidebar'}
                onClick={() => {
                  update({ railCollapsed: !railCollapsed });
                }}
              >
                {railCollapsed ? (
                  <PanelLeftOpen size={20} aria-hidden="true" />
                ) : (
                  <PanelLeftClose size={20} aria-hidden="true" />
                )}
              </button>
            </div>
            <nav aria-label="Teacher" className="sidebar__nav">
              <ul>
                {NAV.map(({ to, label, icon: Icon, end }) => (
                  <li key={to}>
                    <NavLink
                      to={to}
                      end={end ?? false}
                      className="sidebar__link"
                      {...(railCollapsed ? { title: label } : {})}
                    >
                      <span className="sidebar__icon" aria-hidden="true">
                        <Icon size={20} />
                      </span>
                      <motion.span
                        className={railCollapsed ? 'visually-hidden' : 'sidebar__label'}
                        initial={false}
                        animate={{ opacity: railCollapsed ? 0 : 1 }}
                        transition={{ duration: level === 'off' ? 0 : DURATION.sm / 1000 }}
                      >
                        {label}
                      </motion.span>
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="sidebar__footer">
              {!railCollapsed && (
                <div className="console-prefs">
                  <label className="field">
                    <span>Theme</span>
                    <select
                      value={theme}
                      onChange={(e) => {
                        update({ theme: e.target.value as ThemeSetting });
                      }}
                    >
                      {THEMES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Motion</span>
                    <select
                      value={motionSetting}
                      onChange={(e) => {
                        update({ motion: e.target.value as typeof motionSetting });
                      }}
                    >
                      <option value="auto">Automatic</option>
                      <option value="full">Full</option>
                      <option value="reduced">Reduced</option>
                      <option value="off">Off</option>
                    </select>
                  </label>
                </div>
              )}
              <button type="button" className="sidebar__link sidebar__logout" onClick={onLogOut}>
                <span className="sidebar__icon" aria-hidden="true">
                  <LogOut size={20} />
                </span>
                <span className={railCollapsed ? 'visually-hidden' : 'sidebar__label'}>
                  Log out
                </span>
              </button>
            </div>
          </motion.div>
        </aside>
        <div className="app__main">
          <main id="main" tabIndex={-1} className="app__content" key={pathname}>
            <Outlet />
          </main>
        </div>
        <Toaster />
      </div>
    </MotionLevelProvider>
  );
}
