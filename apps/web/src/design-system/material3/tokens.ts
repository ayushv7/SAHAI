import { buildM3ColorRoles, M3_PALETTES, type M3ColorRoles, type M3PaletteOption } from './colors';
import { M3_MOTION } from './motion';
import { M3_ELEVATION, M3_SHAPE, M3_SPACING } from './shapes';
import { buildM3TypographyScale, M3_FONT_FAMILY, type M3TypographyScale } from './typography';

export {
  buildM3ColorRoles,
  buildM3TypographyScale,
  M3_ELEVATION,
  M3_FONT_FAMILY,
  M3_MOTION,
  M3_PALETTES,
  M3_SHAPE,
  M3_SPACING,
  type M3ColorRoles,
  type M3PaletteOption,
  type M3TypographyScale,
};

/**
 * Generates CSS custom properties (--md-sys-*) for Google Material Design 3
 * when uiStyle === 'm3', honoring contrast level & reduced motion.
 */
export function buildM3CssVars(
  roles: M3ColorRoles,
  reducedMotion: boolean,
): Record<string, string> {
  return {
    '--md-sys-color-primary': roles.primary,
    '--md-sys-color-on-primary': roles.onPrimary,
    '--md-sys-color-primary-container': roles.primaryContainer,
    '--md-sys-color-on-primary-container': roles.onPrimaryContainer,
    '--md-sys-color-secondary': roles.secondary,
    '--md-sys-color-on-secondary': roles.onSecondary,
    '--md-sys-color-secondary-container': roles.secondaryContainer,
    '--md-sys-color-on-secondary-container': roles.onSecondaryContainer,
    '--md-sys-color-tertiary': roles.tertiary,
    '--md-sys-color-on-tertiary': roles.onTertiary,
    '--md-sys-color-tertiary-container': roles.tertiaryContainer,
    '--md-sys-color-on-tertiary-container': roles.onTertiaryContainer,
    '--md-sys-color-error': roles.error,
    '--md-sys-color-on-error': roles.onError,
    '--md-sys-color-error-container': roles.errorContainer,
    '--md-sys-color-on-error-container': roles.onErrorContainer,
    '--md-sys-color-surface': roles.surface,
    '--md-sys-color-surface-dim': roles.surfaceDim,
    '--md-sys-color-surface-bright': roles.surfaceBright,
    '--md-sys-color-on-surface': roles.onSurface,
    '--md-sys-color-surface-variant': roles.surfaceVariant,
    '--md-sys-color-on-surface-variant': roles.onSurfaceVariant,
    '--md-sys-color-surface-container-lowest': roles.surfaceContainerLowest,
    '--md-sys-color-surface-container-low': roles.surfaceContainerLow,
    '--md-sys-color-surface-container': roles.surfaceContainer,
    '--md-sys-color-surface-container-high': roles.surfaceContainerHigh,
    '--md-sys-color-surface-container-highest': roles.surfaceContainerHighest,
    '--md-sys-color-outline': roles.outline,
    '--md-sys-color-outline-variant': roles.outlineVariant,
    '--md-sys-color-inverse-surface': roles.inverseSurface,
    '--md-sys-color-inverse-on-surface': roles.inverseOnSurface,
    '--md-sys-color-inverse-primary': roles.inversePrimary,
    '--md-sys-color-scrim': roles.scrim,
    '--md-sys-color-surface-tint': roles.surfaceTint,
    '--md-sys-color-warning': roles.warning,
    '--md-sys-color-on-warning': roles.onWarning,
    '--md-sys-color-warning-container': roles.warningContainer,
    '--md-sys-color-on-warning-container': roles.onWarningContainer,
    '--md-sys-color-success': roles.success,
    '--md-sys-color-on-success': roles.onSuccess,
    '--md-sys-color-success-container': roles.successContainer,
    '--md-sys-color-on-success-container': roles.onSuccessContainer,
    '--md-sys-color-info': roles.info,
    '--md-sys-color-on-info': roles.onInfo,
    '--md-sys-color-info-container': roles.infoContainer,
    '--md-sys-color-on-info-container': roles.onInfoContainer,
    '--md-sys-shape-corner-none': M3_SHAPE.none,
    '--md-sys-shape-corner-extra-small': M3_SHAPE.extraSmall,
    '--md-sys-shape-corner-small': M3_SHAPE.small,
    '--md-sys-shape-corner-medium': M3_SHAPE.medium,
    '--md-sys-shape-corner-large': M3_SHAPE.large,
    '--md-sys-shape-corner-extra-large': M3_SHAPE.extraLarge,
    '--md-sys-shape-corner-full': M3_SHAPE.full,
    '--md-sys-motion-easing-emphasized': M3_MOTION.emphasized,
    '--md-sys-motion-easing-standard': M3_MOTION.standard,
    '--md-sys-motion-duration-short': reducedMotion ? '0ms' : M3_MOTION.durationShort,
    '--md-sys-motion-duration-medium': reducedMotion ? '0ms' : M3_MOTION.durationMedium,
    '--md-sys-motion-duration-long': reducedMotion ? '0ms' : M3_MOTION.durationLong,
  };
}
