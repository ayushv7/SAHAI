import { useEffect, useState } from 'react';

/** Light or dark paper. System follows the device; the choice is saved per app. */
export type ThemeSetting = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

const QUERY = '(prefers-color-scheme: dark)';

export function resolveTheme(setting: ThemeSetting, systemPrefersDark: boolean): Theme {
  if (setting !== 'system') return setting;
  return systemPrefersDark ? 'dark' : 'light';
}

/** Applies the theme to <html data-theme> and follows the device when set to System. */
export function useAppliedTheme(setting: ThemeSetting): Theme {
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(QUERY).matches);

  useEffect(() => {
    const media = window.matchMedia(QUERY);
    const update = () => {
      setSystemDark(media.matches);
    };
    media.addEventListener('change', update);
    return () => {
      media.removeEventListener('change', update);
    };
  }, []);

  const theme = resolveTheme(setting, systemDark);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);
  return theme;
}
