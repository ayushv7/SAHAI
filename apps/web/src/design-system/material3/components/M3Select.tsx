import FormControl from '@mui/material/FormControl';
import MenuItem from '@mui/material/MenuItem';
import Select, { type SelectChangeEvent } from '@mui/material/Select';
import { useSettings } from '../../../stores/settings';

export interface M3SelectOption {
  value: string;
  label: string;
}

export interface M3SelectProps {
  id: string;
  label: string;
  value: string;
  options: readonly M3SelectOption[];
  hint?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  forceM3?: boolean;
}

/**
 * Material Design 3 custom dropdown menu when Material 3 is active (replacing browser-default
 * OS select controls cleanly while preserving accessible classic select semantics).
 */
export function M3Select({
  id,
  label,
  value,
  options,
  hint,
  disabled = false,
  onChange,
  forceM3 = false,
}: M3SelectProps) {
  const isM3 = useSettings((s) => s.uiStyle === 'm3') || forceM3;

  if (!isM3) {
    return (
      <div className="field">
        <label htmlFor={id}>{label}</label>
        {hint && (
          <p className="field__hint" id={`${id}-hint`}>
            {hint}
          </p>
        )}
        <select
          id={id}
          aria-describedby={hint ? `${id}-hint` : undefined}
          value={value}
          disabled={disabled}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className="field m3-select-field">
      <span id={`${id}-label`} className="m3-field-label">
        {label}
      </span>
      {hint && (
        <p className="field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      <FormControl fullWidth size="small" disabled={disabled}>
        <Select
          id={id}
          displayEmpty
          value={value}
          labelId={`${id}-label`}
          inputProps={{ 'aria-label': label }}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(e: SelectChangeEvent) => {
            onChange(e.target.value);
          }}
          sx={{
            borderRadius: '12px',
          }}
        >
          {options.map((opt) => (
            <MenuItem key={opt.value} value={opt.value}>
              {opt.label}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    </div>
  );
}
