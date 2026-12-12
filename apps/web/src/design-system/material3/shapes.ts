export const M3_SHAPE = {
  none: '0px',
  extraSmall: '4px',
  small: '8px',
  medium: '12px',
  large: '16px',
  extraLarge: '28px',
  full: '9999px',
} as const;

export const M3_SPACING = {
  xs: '4px',
  sm: '8px',
  md: '12px',
  lg: '16px',
  xl: '24px',
  xxl: '32px',
} as const;

export const M3_ELEVATION = {
  level0: 'none',
  level1:
    '0 1px 2px color-mix(in srgb, var(--md-sys-color-scrim, #000) 10%, transparent), 0 1px 3px 1px color-mix(in srgb, var(--md-sys-color-scrim, #000) 6%, transparent)',
  level2:
    '0 1px 2px color-mix(in srgb, var(--md-sys-color-scrim, #000) 12%, transparent), 0 2px 6px 2px color-mix(in srgb, var(--md-sys-color-scrim, #000) 8%, transparent)',
  level3:
    '0 4px 8px 3px color-mix(in srgb, var(--md-sys-color-scrim, #000) 14%, transparent), 0 1px 3px color-mix(in srgb, var(--md-sys-color-scrim, #000) 10%, transparent)',
} as const;
