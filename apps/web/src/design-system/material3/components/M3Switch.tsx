import type { ChangeEvent, ReactNode } from 'react';
import Switch from '@mui/material/Switch';
import CheckRounded from '@mui/icons-material/CheckRounded';
import { useSettings } from '../../../stores/settings';

export interface M3SwitchProps {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
  ariaDescribedBy?: string;
  forceM3?: boolean;
}

/**
 * Genuine Material Design 3 Switch (52x32 track semantics, expanding thumb,
 * and optional check icon inside the selected thumb).
 */
export function M3Switch({
  id,
  checked,
  disabled = false,
  onChange,
  label,
  description,
  ariaDescribedBy,
  forceM3 = false,
}: M3SwitchProps) {
  const isM3 = useSettings((s) => s.uiStyle === 'm3') || forceM3;

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    onChange(e.target.checked);
  };

  const control = (
    <Switch
      id={id}
      checked={checked}
      disabled={disabled}
      onChange={handleChange}
      checkedIcon={
        isM3 ? (
          <span
            style={{
              width: 22,
              height: 22,
              borderRadius: '9999px',
              backgroundColor: 'var(--md-sys-color-on-primary, #fff)',
              color: 'var(--md-sys-color-primary, #006a5c)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <CheckRounded sx={{ fontSize: 15 }} aria-hidden="true" />
          </span>
        ) : undefined
      }
      slotProps={{
        input: {
          role: 'switch',
          ...(ariaDescribedBy ? { 'aria-describedby': ariaDescribedBy } : {}),
        },
      }}
    />
  );

  if (!label) return control;

  return (
    <div className="m3-appearance-switch-row">
      <div style={{ minWidth: 0, flex: 1 }}>
        <label htmlFor={id}>
          <strong>{label}</strong>
        </label>
        {description && <p className="field__hint">{description}</p>}
      </div>
      {control}
    </div>
  );
}
