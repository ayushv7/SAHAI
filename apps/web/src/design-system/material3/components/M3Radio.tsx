import type { ReactNode, Ref } from 'react';
import Radio from '@mui/material/Radio';
import RadioButtonCheckedRounded from '@mui/icons-material/RadioButtonCheckedRounded';
import RadioButtonUncheckedRounded from '@mui/icons-material/RadioButtonUncheckedRounded';
import { useSettings } from '../../../stores/settings';

export interface M3RadioProps {
  id?: string | undefined;
  name: string;
  value: string | number;
  checked: boolean;
  disabled?: boolean | undefined;
  onChange: () => void;
  label?: ReactNode;
  inputRef?: Ref<HTMLInputElement> | undefined;
  className?: string | undefined;
  forceM3?: boolean | undefined;
}

/** Genuine Material Design 3 radio control with M3 circular ring & active indicator dot. */
export function M3Radio({
  id,
  name,
  value,
  checked,
  disabled = false,
  onChange,
  label,
  inputRef,
  className = '',
  forceM3 = false,
}: M3RadioProps) {
  const isM3 = useSettings((s) => s.uiStyle === 'm3') || forceM3;

  const handleChange = () => {
    onChange();
  };

  if (!isM3) {
    return (
      <label className={className} htmlFor={id}>
        <input
          ref={inputRef}
          id={id}
          type="radio"
          name={name}
          value={value}
          checked={checked}
          disabled={disabled}
          onChange={handleChange}
        />
        {label}
      </label>
    );
  }

  return (
    <label className={`m3-control-row${className ? ` ${className}` : ''}`} htmlFor={id}>
      <Radio
        id={id}
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={handleChange}
        icon={<RadioButtonUncheckedRounded fontSize="medium" />}
        checkedIcon={<RadioButtonCheckedRounded fontSize="medium" />}
        slotProps={inputRef ? { input: { ref: inputRef } } : undefined}
        sx={{ flexShrink: 0 }}
      />
      <span className="m3-control-row__label">{label}</span>
    </label>
  );
}
