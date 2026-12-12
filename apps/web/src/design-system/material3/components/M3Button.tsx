import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import { useSettings } from '../../../stores/settings';

export type M3ButtonVariant = 'filled' | 'tonal' | 'outlined' | 'text';

export interface M3ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'color'> {
  variant?: M3ButtonVariant;
  compact?: boolean;
  loading?: boolean;
  startIcon?: ReactNode;
  endIcon?: ReactNode;
  forceM3?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** Unified Material Design 3 button with filled, tonal, outlined, and text emphasis levels. */
export function M3Button({
  variant = 'filled',
  compact = false,
  loading = false,
  startIcon,
  endIcon,
  forceM3 = false,
  className = '',
  disabled,
  children,
  type = 'button',
  ...rest
}: M3ButtonProps) {
  const isM3 = useSettings((s) => s.uiStyle === 'm3') || forceM3;

  if (!isM3) {
    const classicVariant =
      variant === 'tonal' || variant === 'outlined'
        ? 'button--secondary'
        : variant === 'text'
          ? 'link-button'
          : '';
    const classes = [
      variant === 'text' ? 'link-button' : 'button',
      classicVariant === 'button--secondary' ? 'button--secondary' : '',
      compact && variant !== 'text' ? 'button--compact' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <button type={type} className={classes} disabled={disabled || loading} {...rest}>
        {startIcon}
        {children}
        {endIcon}
      </button>
    );
  }

  const muiVariant =
    variant === 'outlined' ? 'outlined' : variant === 'text' ? 'text' : 'contained';
  const muiColor = variant === 'tonal' ? 'secondary' : 'primary';

  return (
    <Button
      type={type}
      variant={muiVariant}
      color={muiColor}
      size={compact ? 'small' : 'medium'}
      disabled={disabled || loading}
      startIcon={
        loading ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : startIcon
      }
      endIcon={endIcon}
      className={className}
      sx={{
        minHeight: compact ? 34 : 40,
        paddingInline: compact ? '14px' : '20px',
        whiteSpace: 'normal',
        textAlign: 'center',
        lineHeight: 1.25,
      }}
      {...rest}
    >
      {children}
    </Button>
  );
}
