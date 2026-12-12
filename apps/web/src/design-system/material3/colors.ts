import {
  argbFromHex,
  hexFromArgb,
  Hct,
  MaterialDynamicColors,
  SchemeNeutral,
  SchemeTonalSpot,
  type DynamicColor,
  type DynamicScheme,
} from '@material/material-color-utilities';
import type { M3Palette } from '../../stores/settings';

export interface M3PaletteOption {
  id: M3Palette;
  label: string;
  description: string;
  seedHex: string;
}

export const M3_PALETTES: readonly M3PaletteOption[] = [
  {
    id: 'brand',
    label: 'SAHA brand palette',
    description: 'Sage & teal tonal system derived from SAHA’s core brand colour.',
    seedHex: '#0A7F6F',
  },
  {
    id: 'neutral',
    label: 'Material 3 neutral palette',
    description: 'Calm, low-saturation tonal surfaces built for sustained reading focus.',
    seedHex: '#0A7F6F',
  },
  {
    id: 'indigo',
    label: 'Deep Indigo accent',
    description: 'Crisp Cobalt & Indigo Material 3 scheme with balanced cool containers.',
    seedHex: '#1B6EF3',
  },
  {
    id: 'terracotta',
    label: 'Warm Terracotta accent',
    description: 'Earth-toned terracotta & warm neutral containers for low-glare reading.',
    seedHex: '#B44C1E',
  },
];

export interface M3ColorRoles {
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  onSecondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiary: string;
  onTertiary: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;
  error: string;
  onError: string;
  errorContainer: string;
  onErrorContainer: string;
  surface: string;
  surfaceDim: string;
  surfaceBright: string;
  onSurface: string;
  surfaceVariant: string;
  onSurfaceVariant: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  outline: string;
  outlineVariant: string;
  inverseSurface: string;
  inverseOnSurface: string;
  inversePrimary: string;
  scrim: string;
  surfaceTint: string;
  warning: string;
  onWarning: string;
  warningContainer: string;
  onWarningContainer: string;
  success: string;
  onSuccess: string;
  successContainer: string;
  onSuccessContainer: string;
  info: string;
  onInfo: string;
  infoContainer: string;
  onInfoContainer: string;
}

const mdc = new MaterialDynamicColors();

function colorHex(scheme: DynamicScheme, role: DynamicColor): string {
  return hexFromArgb(role.getArgb(scheme));
}

/**
 * Generates Material Design 3 light or dark tonal roles from SAHA's seed color
 * using Google's official HCT color utilities, respecting high-contrast preferences.
 */
export function buildM3ColorRoles(
  paletteId: M3Palette,
  mode: 'light' | 'dark',
  contrastFloat = 0,
): M3ColorRoles {
  const isDark = mode === 'dark';
  const entry = M3_PALETTES.find((p) => p.id === paletteId) ?? M3_PALETTES[0];
  const sourceHct = Hct.fromInt(argbFromHex(entry ? entry.seedHex : '#0A7F6F'));
  const clampedContrast = Math.max(-0.25, Math.min(1.0, contrastFloat));

  const scheme: DynamicScheme =
    paletteId === 'neutral'
      ? new SchemeNeutral(sourceHct, isDark, clampedContrast)
      : new SchemeTonalSpot(sourceHct, isDark, clampedContrast);

  const successScheme = new SchemeTonalSpot(
    Hct.fromInt(argbFromHex('#1B6E3A')),
    isDark,
    clampedContrast,
  );
  const warningScheme = new SchemeTonalSpot(
    Hct.fromInt(argbFromHex('#9C5400')),
    isDark,
    clampedContrast,
  );
  const infoScheme = new SchemeTonalSpot(
    Hct.fromInt(argbFromHex('#0B57D0')),
    isDark,
    clampedContrast,
  );

  return {
    primary: colorHex(scheme, mdc.primary()),
    onPrimary: colorHex(scheme, mdc.onPrimary()),
    primaryContainer: colorHex(scheme, mdc.primaryContainer()),
    onPrimaryContainer: colorHex(scheme, mdc.onPrimaryContainer()),
    secondary: colorHex(scheme, mdc.secondary()),
    onSecondary: colorHex(scheme, mdc.onSecondary()),
    secondaryContainer: colorHex(scheme, mdc.secondaryContainer()),
    onSecondaryContainer: colorHex(scheme, mdc.onSecondaryContainer()),
    tertiary: colorHex(scheme, mdc.tertiary()),
    onTertiary: colorHex(scheme, mdc.onTertiary()),
    tertiaryContainer: colorHex(scheme, mdc.tertiaryContainer()),
    onTertiaryContainer: colorHex(scheme, mdc.onTertiaryContainer()),
    error: colorHex(scheme, mdc.error()),
    onError: colorHex(scheme, mdc.onError()),
    errorContainer: colorHex(scheme, mdc.errorContainer()),
    onErrorContainer: colorHex(scheme, mdc.onErrorContainer()),
    surface: colorHex(scheme, mdc.surface()),
    surfaceDim: colorHex(scheme, mdc.surfaceDim()),
    surfaceBright: colorHex(scheme, mdc.surfaceBright()),
    onSurface: colorHex(scheme, mdc.onSurface()),
    surfaceVariant: colorHex(scheme, mdc.surfaceVariant()),
    onSurfaceVariant: colorHex(scheme, mdc.onSurfaceVariant()),
    surfaceContainerLowest: colorHex(scheme, mdc.surfaceContainerLowest()),
    surfaceContainerLow: colorHex(scheme, mdc.surfaceContainerLow()),
    surfaceContainer: colorHex(scheme, mdc.surfaceContainer()),
    surfaceContainerHigh: colorHex(scheme, mdc.surfaceContainerHigh()),
    surfaceContainerHighest: colorHex(scheme, mdc.surfaceContainerHighest()),
    outline: colorHex(scheme, mdc.outline()),
    outlineVariant: colorHex(scheme, mdc.outlineVariant()),
    inverseSurface: colorHex(scheme, mdc.inverseSurface()),
    inverseOnSurface: colorHex(scheme, mdc.inverseOnSurface()),
    inversePrimary: colorHex(scheme, mdc.inversePrimary()),
    scrim: colorHex(scheme, mdc.scrim()),
    surfaceTint: colorHex(scheme, mdc.surfaceTint()),
    warning: colorHex(warningScheme, mdc.primary()),
    onWarning: colorHex(warningScheme, mdc.onPrimary()),
    warningContainer: colorHex(warningScheme, mdc.primaryContainer()),
    onWarningContainer: colorHex(warningScheme, mdc.onPrimaryContainer()),
    success: colorHex(successScheme, mdc.primary()),
    onSuccess: colorHex(successScheme, mdc.onPrimary()),
    successContainer: colorHex(successScheme, mdc.primaryContainer()),
    onSuccessContainer: colorHex(successScheme, mdc.onPrimaryContainer()),
    info: colorHex(infoScheme, mdc.primary()),
    onInfo: colorHex(infoScheme, mdc.onPrimary()),
    infoContainer: colorHex(infoScheme, mdc.primaryContainer()),
    onInfoContainer: colorHex(infoScheme, mdc.onPrimaryContainer()),
  };
}
