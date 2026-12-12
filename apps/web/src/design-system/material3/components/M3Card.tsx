import type { HTMLAttributes, ReactNode } from 'react';
import Card from '@mui/material/Card';
import { useSettings } from '../../../stores/settings';

export type M3CardVariant = 'elevated' | 'filled' | 'outlined';

export interface M3CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: M3CardVariant;
  children: ReactNode;
  forceM3?: boolean;
}

/** Material Design 3 Card container supporting elevated, filled, and outlined tonal hierarchy. */
export function M3Card({
  variant = 'outlined',
  children,
  forceM3 = false,
  className = '',
  ...rest
}: M3CardProps) {
  const isM3 = useSettings((s) => s.uiStyle === 'm3') || forceM3;

  if (!isM3) {
    return (
      <div className={`card${className ? ` ${className}` : ''}`} {...rest}>
        {children}
      </div>
    );
  }

  const bg =
    variant === 'filled'
      ? 'var(--md-sys-color-surface-container-highest)'
      : variant === 'elevated'
        ? 'var(--md-sys-color-surface-container-low)'
        : 'var(--md-sys-color-surface)';

  return (
    <Card
      variant={variant === 'outlined' ? 'outlined' : 'elevation'}
      elevation={variant === 'elevated' ? 1 : 0}
      className={className}
      sx={{
        borderRadius: '16px',
        backgroundColor: bg,
        border:
          variant === 'outlined'
            ? '1px solid var(--md-sys-color-outline-variant)'
            : '1px solid transparent',
        padding: '16px',
        minWidth: 0,
        maxWidth: '100%',
        boxSizing: 'border-box',
      }}
      {...rest}
    >
      {children}
    </Card>
  );
}
