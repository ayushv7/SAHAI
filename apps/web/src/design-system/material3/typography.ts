export const M3_FONT_FAMILY =
  "'Roboto Flex', 'Roboto', 'Atkinson Hyperlegible', system-ui, -apple-system, sans-serif";

export type M3TypeRole = {
  fontSize: string;
  lineHeight: number;
  fontWeight: number;
  letterSpacing: string;
};

export interface M3TypographyScale {
  displayLarge: M3TypeRole;
  displayMedium: M3TypeRole;
  displaySmall: M3TypeRole;
  headlineLarge: M3TypeRole;
  headlineMedium: M3TypeRole;
  headlineSmall: M3TypeRole;
  titleLarge: M3TypeRole;
  titleMedium: M3TypeRole;
  titleSmall: M3TypeRole;
  bodyLarge: M3TypeRole;
  bodyMedium: M3TypeRole;
  bodySmall: M3TypeRole;
  labelLarge: M3TypeRole;
  labelMedium: M3TypeRole;
  labelSmall: M3TypeRole;
}

/**
 * Material Design 3 type scale scaled comfortably against the student's text preference
 * without oversized lesson headings.
 */
export function buildM3TypographyScale(textScaleFactor = 1): M3TypographyScale {
  const s = (rem: number) => `${(rem * textScaleFactor).toFixed(3)}rem`;
  return {
    displayLarge: { fontSize: s(2.4), lineHeight: 1.15, fontWeight: 500, letterSpacing: '-0.02em' },
    displayMedium: {
      fontSize: s(2.1),
      lineHeight: 1.18,
      fontWeight: 500,
      letterSpacing: '-0.015em',
    },
    displaySmall: { fontSize: s(1.85), lineHeight: 1.2, fontWeight: 500, letterSpacing: '-0.01em' },
    headlineLarge: {
      fontSize: s(1.75),
      lineHeight: 1.22,
      fontWeight: 500,
      letterSpacing: '-0.01em',
    },
    headlineMedium: {
      fontSize: s(1.45),
      lineHeight: 1.25,
      fontWeight: 500,
      letterSpacing: '-0.005em',
    },
    headlineSmall: { fontSize: s(1.25), lineHeight: 1.3, fontWeight: 500, letterSpacing: '0em' },
    titleLarge: { fontSize: s(1.18), lineHeight: 1.32, fontWeight: 500, letterSpacing: '0em' },
    titleMedium: { fontSize: s(1.0), lineHeight: 1.4, fontWeight: 500, letterSpacing: '0.01em' },
    titleSmall: { fontSize: s(0.875), lineHeight: 1.4, fontWeight: 500, letterSpacing: '0.01em' },
    bodyLarge: { fontSize: s(1.0), lineHeight: 1.55, fontWeight: 400, letterSpacing: '0.01em' },
    bodyMedium: { fontSize: s(0.875), lineHeight: 1.45, fontWeight: 400, letterSpacing: '0.015em' },
    bodySmall: { fontSize: s(0.75), lineHeight: 1.38, fontWeight: 400, letterSpacing: '0.02em' },
    labelLarge: { fontSize: s(0.875), lineHeight: 1.3, fontWeight: 500, letterSpacing: '0.01em' },
    labelMedium: { fontSize: s(0.75), lineHeight: 1.3, fontWeight: 500, letterSpacing: '0.03em' },
    labelSmall: { fontSize: s(0.6875), lineHeight: 1.25, fontWeight: 500, letterSpacing: '0.04em' },
  };
}
