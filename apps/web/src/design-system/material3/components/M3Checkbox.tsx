import type { ChangeEvent, ReactNode } from 'react';
import Checkbox from '@mui/material/Checkbox';
import CheckBoxOutlineBlankRounded from '@mui/icons-material/CheckBoxOutlineBlankRounded';
import CheckBoxRounded from '@mui/icons-material/CheckBoxRounded';
import IndeterminateCheckBoxRounded from '@mui/icons-material/IndeterminateCheckBoxRounded';
import { useSettings } from '../../../stores/settings';

export interface M3CheckboxProps {
  id?: string;
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  'aria-label'?: string;
  forceM3?: boolean;
  className?: string;
}

/** Genuine Material Design 3 checkbox supporting checked, unchecked, indeterminate, focus & disabled states. */
export function M3Checkbox({
  id,
  checked,
  indeterminate = false,
  disabled = false,
  onChange,
  label,
  'aria-label': ariaLabel,
  forceM3 = false,
  className = '',
}: M3CheckboxProps) {
  const isM3 = useSettings((s) => s.uiStyle === 'm3') || forceM3;

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    onChange(e.target.checked);
  };

  if (!isM3) {
    const input = (
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={handleChange}
      />
    );
    if (!label) return input;
    return (
      <label className={`m3-control-row${className ? ` ${className}` : ''}`} htmlFor={id}>
        {input}
        <span>{label}</span>
      </label>
    );
  }

  const box = (
    <Checkbox
      id={id}
      checked={checked}
      indeterminate={indeterminate}
      disabled={disabled}
      onChange={handleChange}
      icon={<CheckBoxOutlineBlankRounded fontSize="medium" />}
      checkedIcon={<CheckBoxRounded fontSize="medium" />}
      indeterminateIcon={<IndeterminateCheckBoxRounded fontSize="medium" />}
      slotProps={{
        input: {
          ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
        },
      }}
      sx={{ flexShrink: 0 }}
    />
  );

  if (!label) return box;
  return (
    <label className={`m3-control-row${className ? ` ${className}` : ''}`} htmlFor={id}>
      {box}
      <span className="m3-control-row__label">{label}</span>
    </label>
  );
}
