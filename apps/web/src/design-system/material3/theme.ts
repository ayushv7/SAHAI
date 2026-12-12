import { createTheme, type Theme } from '@mui/material/styles';
import { buildM3TypographyScale, M3_FONT_FAMILY, M3_MOTION, type M3ColorRoles } from './tokens';

/**
 * Builds SAHA's central @mui/material@9.6.0 Material Design 3 theme.
 * Deliberately overrides MD2 defaults (Checkbox, Radio, Switch, Slider, Select,
 * TextField, Dialog, Menu, Progress, Chip, Button) to strictly follow M3 specs.
 */
export function buildMuiM3Theme({
  roles,
  mode,
  textScaleFactor = 1,
  reducedMotion = false,
  highContrast = false,
}: {
  roles: M3ColorRoles;
  mode: 'light' | 'dark';
  textScaleFactor?: number;
  reducedMotion?: boolean;
  highContrast?: boolean;
}): Theme {
  const typeScale = buildM3TypographyScale(textScaleFactor);
  const dur = (ms: number) => (reducedMotion ? 0 : ms);

  return createTheme({
    cssVariables: true,
    palette: {
      mode,
      primary: {
        main: roles.primary,
        contrastText: roles.onPrimary,
        light: roles.primaryContainer,
        dark: roles.inversePrimary,
      },
      secondary: {
        main: roles.secondary,
        contrastText: roles.onSecondary,
        light: roles.secondaryContainer,
      },
      error: {
        main: roles.error,
        contrastText: roles.onError,
        light: roles.errorContainer,
      },
      warning: {
        main: roles.warning,
        contrastText: roles.onWarning,
        light: roles.warningContainer,
      },
      success: {
        main: roles.success,
        contrastText: roles.onSuccess,
        light: roles.successContainer,
      },
      info: {
        main: roles.info,
        contrastText: roles.onInfo,
        light: roles.infoContainer,
      },
      background: {
        default: roles.surface,
        paper: roles.surfaceContainerLow,
      },
      text: {
        primary: roles.onSurface,
        secondary: roles.onSurfaceVariant,
      },
      divider: highContrast ? roles.outline : roles.outlineVariant,
    },
    shape: {
      borderRadius: 12,
    },
    transitions: {
      easing: {
        easeInOut: M3_MOTION.emphasized,
        easeOut: M3_MOTION.emphasizedDecelerate,
        easeIn: M3_MOTION.emphasizedAccelerate,
        sharp: M3_MOTION.standard,
      },
      duration: {
        shortest: dur(100),
        shorter: dur(150),
        short: dur(200),
        standard: dur(250),
        complex: dur(320),
        enteringScreen: dur(225),
        leavingScreen: dur(180),
      },
    },
    typography: {
      fontFamily: M3_FONT_FAMILY,
      h1: typeScale.headlineLarge,
      h2: typeScale.headlineMedium,
      h3: typeScale.headlineSmall,
      subtitle1: typeScale.titleMedium,
      subtitle2: typeScale.titleSmall,
      body1: typeScale.bodyLarge,
      body2: typeScale.bodyMedium,
      button: {
        ...typeScale.labelLarge,
        textTransform: 'none',
      },
      caption: typeScale.bodySmall,
    },
    components: {
      MuiButton: {
        defaultProps: {
          disableElevation: true,
        },
        styleOverrides: {
          root: {
            borderRadius: 9999,
            minHeight: 40,
            paddingInline: 20,
            textTransform: 'none',
            fontWeight: 500,
            lineHeight: 1.25,
            transition: reducedMotion ? 'none' : undefined,
          },
          contained: {
            '&.MuiButton-colorPrimary': {
              backgroundColor: roles.primary,
              color: roles.onPrimary,
            },
            '&.MuiButton-colorSecondary': {
              backgroundColor: roles.secondaryContainer,
              color: roles.onSecondaryContainer,
            },
          },
          outlined: {
            borderColor: roles.outline,
            color: roles.primary,
          },
        },
      },
      MuiIconButton: {
        styleOverrides: {
          root: {
            borderRadius: 9999,
            color: roles.onSurfaceVariant,
            '&:hover': {
              backgroundColor: `color-mix(in srgb, ${roles.onSurface} 8%, transparent)`,
              color: roles.onSurface,
            },
            '&.Mui-focusVisible': {
              outline: `3px solid ${roles.primary}`,
              outlineOffset: 2,
            },
          },
        },
      },
      MuiCheckbox: {
        styleOverrides: {
          root: {
            padding: 9,
            borderRadius: 9999,
            color: roles.onSurfaceVariant,
            '&:hover': {
              backgroundColor: `color-mix(in srgb, ${roles.primary} 8%, transparent)`,
            },
            '&.Mui-checked, &.MuiCheckbox-indeterminate': {
              color: roles.primary,
            },
            '&.Mui-disabled': {
              color: roles.onSurface,
              opacity: 0.38,
            },
            '&.Mui-focusVisible': {
              outline: `3px solid ${roles.primary}`,
              outlineOffset: 1,
            },
          },
        },
      },
      MuiRadio: {
        styleOverrides: {
          root: {
            padding: 9,
            borderRadius: 9999,
            color: roles.onSurfaceVariant,
            '&:hover': {
              backgroundColor: `color-mix(in srgb, ${roles.primary} 8%, transparent)`,
            },
            '&.Mui-checked': {
              color: roles.primary,
            },
            '&.Mui-disabled': {
              color: roles.onSurface,
              opacity: 0.38,
            },
            '&.Mui-focusVisible': {
              outline: `3px solid ${roles.primary}`,
              outlineOffset: 1,
            },
          },
        },
      },
      MuiSwitch: {
        styleOverrides: {
          root: {
            width: 58,
            height: 38,
            padding: 3,
            display: 'inline-flex',
            alignItems: 'center',
          },
          switchBase: {
            padding: 7,
            transitionDuration: reducedMotion ? '0ms' : '180ms',
            '&.Mui-checked': {
              transform: 'translateX(20px)',
              color: roles.onPrimary,
              '& + .MuiSwitch-track': {
                backgroundColor: roles.primary,
                borderColor: roles.primary,
                opacity: 1,
              },
              '& .MuiSwitch-thumb': {
                width: 22,
                height: 22,
                backgroundColor: roles.onPrimary,
              },
            },
            '&.Mui-disabled': {
              color: roles.onSurface,
              opacity: 0.55,
              '& + .MuiSwitch-track': {
                backgroundColor: roles.onSurface,
                borderColor: 'transparent',
                opacity: 0.22,
              },
            },
          },
          thumb: {
            boxShadow: 'none',
            width: 16,
            height: 16,
            backgroundColor: roles.outline,
            transition: reducedMotion ? 'none' : 'all 180ms cubic-bezier(0.2, 0, 0, 1)',
          },
          track: {
            borderRadius: 9999,
            opacity: 1,
            backgroundColor: roles.surfaceContainerHighest,
            border: `2px solid ${roles.outline}`,
            transition: reducedMotion
              ? 'none'
              : 'background-color 180ms ease, border-color 180ms ease',
          },
        },
      },
      MuiSlider: {
        styleOverrides: {
          root: {
            color: roles.primary,
            height: 16,
            paddingBlock: '14px',
            boxSizing: 'border-box',
          },
          rail: {
            height: 12,
            borderRadius: 9999,
            opacity: 1,
            backgroundColor: roles.surfaceContainerHighest,
            border: `1px solid ${roles.outlineVariant}`,
          },
          track: {
            height: 12,
            borderRadius: 9999,
            border: 'none',
            backgroundColor: roles.primary,
          },
          mark: {
            width: 4,
            height: 4,
            borderRadius: 9999,
            backgroundColor: roles.onSurfaceVariant,
          },
          markActive: {
            backgroundColor: roles.onPrimary,
            opacity: 0.9,
          },
          thumb: {
            width: 20,
            height: 28,
            borderRadius: 9999,
            backgroundColor: roles.primary,
            border: `3px solid ${roles.surface}`,
            boxShadow: `0 1px 4px color-mix(in srgb, ${roles.scrim} 28%, transparent)`,
            transition: reducedMotion ? 'none' : undefined,
            '&:hover, &.Mui-focusVisible': {
              boxShadow: `0 0 0 6px color-mix(in srgb, ${roles.primary} 22%, transparent)`,
            },
          },
          valueLabel: {
            borderRadius: 9999,
            backgroundColor: roles.inverseSurface,
            color: roles.inverseOnSurface,
            fontSize: '0.78rem',
            fontWeight: 600,
            padding: '4px 10px',
          },
        },
      },
      MuiCard: {
        defaultProps: {
          elevation: 0,
        },
        styleOverrides: {
          root: {
            borderRadius: 16,
            backgroundColor: roles.surfaceContainerLow,
            border: `1px solid ${highContrast ? roles.outline : roles.outlineVariant}`,
            color: roles.onSurface,
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: {
            borderRadius: 8,
            fontWeight: 500,
          },
          outlined: {
            borderColor: roles.outline,
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 12,
            backgroundColor: roles.surfaceContainerLowest,
            color: roles.onSurface,
            '& .MuiOutlinedInput-notchedOutline': {
              borderColor: roles.outline,
            },
            '&:hover .MuiOutlinedInput-notchedOutline': {
              borderColor: roles.onSurface,
            },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
              borderColor: roles.primary,
              borderWidth: 2,
            },
          },
        },
      },
      MuiSelect: {
        styleOverrides: {
          select: {
            paddingBlock: '10px',
            minHeight: '1.4em',
            display: 'flex',
            alignItems: 'center',
          },
        },
      },
      MuiMenu: {
        styleOverrides: {
          paper: {
            borderRadius: 12,
            backgroundColor: roles.surfaceContainer,
            backgroundImage: 'none',
            border: `1px solid ${roles.outlineVariant}`,
            boxShadow: `0 4px 12px color-mix(in srgb, ${roles.scrim} 18%, transparent)`,
          },
        },
      },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            borderRadius: 8,
            marginInline: 6,
            marginBlock: 2,
            minHeight: 42,
            '&.Mui-selected': {
              backgroundColor: roles.secondaryContainer,
              color: roles.onSecondaryContainer,
              fontWeight: 600,
            },
            '&.Mui-selected:hover': {
              backgroundColor: roles.secondaryContainer,
            },
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            borderRadius: 28,
            backgroundColor: roles.surfaceContainerHigh,
            backgroundImage: 'none',
            color: roles.onSurface,
            border: `1px solid ${roles.outlineVariant}`,
          },
        },
      },
      MuiLinearProgress: {
        styleOverrides: {
          root: {
            height: 6,
            borderRadius: 9999,
            backgroundColor: roles.secondaryContainer,
          },
          bar: {
            borderRadius: 9999,
            backgroundColor: roles.primary,
          },
        },
      },
      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            borderRadius: 6,
            backgroundColor: roles.inverseSurface,
            color: roles.inverseOnSurface,
            fontSize: '0.78rem',
            paddingInline: 10,
            paddingBlock: 6,
          },
        },
      },
      MuiTabs: {
        styleOverrides: {
          indicator: {
            height: 3,
            borderRadius: '3px 3px 0 0',
            backgroundColor: roles.primary,
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            fontWeight: 500,
            minHeight: 48,
          },
        },
      },
      MuiAlert: {
        styleOverrides: {
          root: {
            borderRadius: 12,
          },
        },
      },
    },
  });
}
