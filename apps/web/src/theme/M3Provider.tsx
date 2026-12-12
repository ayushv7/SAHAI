import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ThemeProvider } from '@mui/material/styles';
import { reducedMotion } from '../lib/motion';
import { useSettings } from '../stores/settings';
import { buildM3ColorRoles, buildM3CssVars } from '../design-system/material3/tokens';
import { buildMuiM3Theme } from '../design-system/material3/theme';

function useResolvedSystemTheme(themeSetting: 'system' | 'light' | 'dark'): 'light' | 'dark' {
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false,
  );

  useEffect(() => {
    if (themeSetting !== 'system' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => {
      setSystemDark(event.matches);
    };
    mq.addEventListener('change', onChange);
    return () => {
      mq.removeEventListener('change', onChange);
    };
  }, [themeSetting]);

  return themeSetting === 'system' ? (systemDark ? 'dark' : 'light') : themeSetting;
}

const KNOWN_M3_CSS_KEYS = Object.keys(
  buildM3CssVars(buildM3ColorRoles('brand', 'light', 0), false),
);

/**
 * Root-level Material Design 3 ThemeProvider.
 * Syncs HCT tonal tokens (--md-sys-*) onto <html> when Material 3 is active and
 * cleanly restores original Paper CSS when toggled back to classic style.
 */
export function M3Provider({ children }: { children: ReactNode }) {
  const uiStyle = useSettings((s) => s.uiStyle);
  const m3Palette = useSettings((s) => s.m3Palette);
  const themeSetting = useSettings((s) => s.theme);
  const contrast = useSettings((s) => s.contrast);
  const contrastLevel = useSettings((s) => s.contrastLevel);
  const textLevel = useSettings((s) => s.textLevel);
  const textSize = useSettings((s) => s.textSize);
  const motionSetting = useSettings((s) => s.motion);

  const mode = useResolvedSystemTheme(themeSetting);
  const highContrast = contrast === 'high' || contrastLevel >= 5;
  const contrastFloat = highContrast
    ? 0.85
    : contrastLevel === 1
      ? -0.15
      : (contrastLevel - 2) * 0.25;
  const isReducedMotion =
    motionSetting === 'off' ||
    motionSetting === 'reduced' ||
    (motionSetting === 'auto' && reducedMotion());

  const textScaleFactor =
    textSize === 'x-large' || textLevel === 5
      ? 1.25
      : textSize === 'large' || textLevel >= 3
        ? 1.125
        : 1;

  const roles = useMemo(
    () => buildM3ColorRoles(m3Palette, mode, contrastFloat),
    [m3Palette, mode, contrastFloat],
  );

  const muiTheme = useMemo(
    () =>
      buildMuiM3Theme({
        roles,
        mode,
        textScaleFactor,
        reducedMotion: isReducedMotion,
        highContrast,
      }),
    [roles, mode, textScaleFactor, isReducedMotion, highContrast],
  );

  useEffect(() => {
    const root = document.documentElement;
    if (uiStyle === 'm3') {
      const vars = buildM3CssVars(roles, isReducedMotion);
      for (const [k, v] of Object.entries(vars)) {
        root.style.setProperty(k, v);
      }
    } else {
      for (const k of KNOWN_M3_CSS_KEYS) {
        root.style.removeProperty(k);
      }
    }
  }, [uiStyle, roles, isReducedMotion]);

  return <ThemeProvider theme={muiTheme}>{children}</ThemeProvider>;
}
