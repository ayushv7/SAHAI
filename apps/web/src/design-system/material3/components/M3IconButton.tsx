import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import IconButton from '@mui/material/IconButton';
import { useSettings } from '../../../stores/settings';

export interface M3IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'color'> {
  children: ReactNode;
  selected?: boolean;
  forceM3?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** Accessible 40px Material 3 circular icon button with standard state layers. */
export function M3IconButton({
  children,
  selected = false,
  forceM3 = false,
  className = '',
  type = 'button',
  ...rest
}: M3IconButtonProps) {
  const isM3 = useSettings((s) => s.uiStyle === 'm3') || forceM3;

  if (!isM3) {
    return (
      <button type={type} className={`icon-button${className ? ` ${className}` : ''}`} {...rest}>
        {children}
      </button>
    );
  }

  return (
    <IconButton
      type={type}
      className={className}
      sx={{
        width: 40,
        height: 40,
        flexShrink: 0,
        backgroundColor: selected ? 'var(--md-sys-color-secondary-container)' : undefined,
        color: selected ? 'var(--md-sys-color-on-secondary-container)' : undefined,
      }}
      {...rest}
    >
      {children}
    </IconButton>
  );
}
