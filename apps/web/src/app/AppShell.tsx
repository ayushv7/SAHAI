import { useEffect, useRef, ViewTransition } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { Menu } from 'lucide-react';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { applySettings, useSettings } from '../stores/settings';
import { useAppliedTheme } from '@saha/ui/theme';
import { useConnectivity, useNetwork } from '../stores/network';
import { useUi } from '../stores/ui';
import { MotionProvider } from '../lib/motion/MotionProvider';
import { useConnectivityMonitor } from '../lib/offline/useConnectivityMonitor';
import { usePointerNarration } from '../lib/speech/usePointerNarration';
import { DemoModeBadge } from '../components/DemoModeBadge';
import { ReadOnHoverButton } from '../components/ReadOnHoverButton';
import { VoiceCommandButton } from '../components/VoiceCommandButton';
import { ComfortCheckIn } from '../components/adaptive/ComfortCheckIn';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { LiveAnnouncer } from '../components/LiveAnnouncer';
import { NetworkSwitch } from '../components/network/NetworkSwitch';
import { OfflineBanner } from '../components/network/OfflineBanner';
import { SyncCounter } from '../components/network/SyncCounter';
import { OnboardingDialog } from '../components/profile/OnboardingDialog';
import { ProfileSheet } from '../components/profile/ProfileSheet';
import { Sidebar } from '../components/shell/Sidebar';
import { TabBar } from '../components/shell/TabBar';
import { Toaster } from '../components/shell/Toaster';
import { AdaptiveIcon } from '../theme/M3Icons';
import { M3Provider } from '../theme/M3Provider';
import type { ShellContext } from './shell-context';

function useApplySettings() {
  const textSize = useSettings((s) => s.textSize);
  const contrast = useSettings((s) => s.contrast);
  const spacing = useSettings((s) => s.spacing);
  const readingWidth = useSettings((s) => s.readingWidth);
  const captionSize = useSettings((s) => s.captionSize);
  const dyslexia = useSettings((s) => s.dyslexia);
  const textLevel = useSettings((s) => s.textLevel);
  const highlightLevel = useSettings((s) => s.highlightLevel);
  const contrastLevel = useSettings((s) => s.contrastLevel);
  const uiStyle = useSettings((s) => s.uiStyle);
  const m3Palette = useSettings((s) => s.m3Palette);
  useAppliedTheme(useSettings((s) => s.theme));
  useEffect(() => {
    applySettings(
      {
        textSize,
        contrast,
        spacing,
        readingWidth,
        captionSize,
        dyslexia,
        textLevel,
        highlightLevel,
        contrastLevel,
        uiStyle,
        m3Palette,
      },
      document.documentElement,
    );
  }, [
    textSize,
    contrast,
    spacing,
    readingWidth,
    captionSize,
    dyslexia,
    textLevel,
    highlightLevel,
    contrastLevel,
    uiStyle,
    m3Palette,
  ]);
}

/** After client-side navigation, move focus to the new page's heading so screen readers announce it. */
function useFocusOnNavigate() {
  const { pathname } = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    // Wait a frame so the new page (and its h1) has rendered.
    const frame = requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>('main h1');
      (heading ?? document.getElementById('main'))?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [pathname]);
}

/** Below 1024px the sidebar opens as a modal drawer (focus stays inside; Escape closes). */
function Drawer() {
  const open = useUi((s) => s.drawerOpen);
  const setOpen = useUi((s) => s.setDrawerOpen);
  const dialog = useRef<HTMLDialogElement>(null);
  const { pathname } = useLocation();

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  useEffect(() => {
    setOpen(false);
  }, [pathname, setOpen]);

  return (
    <dialog
      ref={dialog}
      className="drawer"
      aria-label="Menu"
      onClose={() => {
        setOpen(false);
      }}
    >
      {open && <Sidebar variant="drawer" />}
    </dialog>
  );
}

function Tools({ health }: { health: ShellContext['health'] }) {
  const environment = useNetwork((s) => s.environment);
  return (
    <div className="topbar__tools">
      <SyncCounter />
      {environment !== 'production' && <NetworkSwitch />}
      <DemoModeBadge health={health} />
    </div>
  );
}

export function AppShell() {
  const { pathname } = useLocation();
  const health = useAsync((signal) => api.health(signal), 'health');
  const { server } = useConnectivity();
  const refreshHealth = health.refresh;
  const setEnvironment = useNetwork((s) => s.setEnvironment);
  const openDrawer = useUi((s) => s.setDrawerOpen);
  useApplySettings();
  useFocusOnNavigate();
  usePointerNarration();
  useConnectivityMonitor();
  // Sync server environment mode and refresh providers when the school server returns.
  useEffect(() => {
    if (health.state.status === 'success' && health.state.data.environment) {
      setEnvironment(health.state.data.environment);
    }
  }, [health.state, setEnvironment]);
  useEffect(() => {
    if (server) refreshHealth();
  }, [server, refreshHealth]);
  const context: ShellContext = { health: health.state };

  const content = (
    <main id="main" tabIndex={-1} className="app__content">
      <ErrorBoundary key={pathname}>
        {/* React view transitions: pages cross-fade with an 8px slide (see paper.css). */}
        <ViewTransition key={pathname} enter="page-enter" exit="page-exit" default="none">
          <div className="page">
            <Outlet context={context} />
          </div>
        </ViewTransition>
      </ErrorBoundary>
    </main>
  );

  return (
    <M3Provider>
      <MotionProvider>
        <div className="app">
          <a className="skip-link" href="#main">
            Skip to main content
          </a>
          <aside className="app__sidebar" aria-label="Sidebar">
            <Sidebar variant="rail" />
          </aside>
          <div className="app__main">
            <header className="topbar">
              <button
                type="button"
                className="icon-button topbar__menu"
                aria-label="Open the menu"
                onClick={() => {
                  openDrawer(true);
                }}
              >
                <AdaptiveIcon name="menu" Lucide={Menu} size={22} />
              </button>
              <Link className="wordmark topbar__brand" to="/">
                SAHA
              </Link>
              <ReadOnHoverButton />
              <VoiceCommandButton />
              <Tools health={health.state} />
            </header>
            <OfflineBanner />
            {content}
            <footer className="site-footer">
              <p>
                SAHA by Team Orbis. Works on the school network without internet.{' '}
                <Link to="/accessibility">Accessibility &amp; privacy</Link>
              </p>
            </footer>
          </div>
          <TabBar />
          <Drawer />
          <ProfileSheet />
          <Toaster />
          <ComfortCheckIn />
          <LiveAnnouncer />
          <OnboardingDialog />
        </div>
      </MotionProvider>
    </M3Provider>
  );
}
