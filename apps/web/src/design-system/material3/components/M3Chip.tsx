import type { ReactNode } from 'react';
import Chip from '@mui/material/Chip';
import CheckRounded from '@mui/icons-material/CheckRounded';
import { useSettings } from '../../../stores/settings';

export interface M3ChipProps {
  label: string;
  selected?: boolean;
  icon?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  forceM3?: boolean;
  className?: string;
}

/** Material Design 3 Assist / Filter chip with secondary-container active fill & leading checkmark. */
export function M3Chip({
  label,
  selected = false,
  icon,
  onClick,
  disabled = false,
  forceM3 = false,
  className = '',
}: M3ChipProps) {
  const isM3 = useSettings((s) => s.uiStyle === 'm3') || forceM3;

  if (!isM3) {
    return onClick ? (
      <button
        type="button"
        className={`chip${selected ? ' is-selected' : ''}${className ? ` ${className}` : ''}`}
        aria-pressed={selected}
        disabled={disabled}
        onClick={onClick}
      >
        {label}
      </button>
    ) : (
      <span className={`chip${className ? ` ${className}` : ''}`}>{label}</span>
    );
  }

  return (
    <Chip
      label={label}
      variant={selected ? 'filled' : 'outlined'}
      disabled={disabled}
      onClick={onClick}
      icon={
        selected ? (
          <CheckRounded sx={{ fontSize: 16 }} aria-hidden="true" />
        ) : icon ? (
          <>{icon}</>
        ) : undefined
      }
      className={className}
      sx={{
        borderRadius: '8px',
        minHeight: 32,
        backgroundColor: selected ? 'var(--md-sys-color-secondary-container)' : 'transparent',
        color: selected
          ? 'var(--md-sys-color-on-secondary-container)'
          : 'var(--md-sys-color-on-surface-variant)',
        borderColor: selected ? 'transparent' : 'var(--md-sys-color-outline)',
        '& .MuiChip-icon': { color: 'inherit' },
      }}
    />
  );
}
