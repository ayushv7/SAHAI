import type { InputHTMLAttributes, ReactNode, Ref } from 'react';
import InputAdornment from '@mui/material/InputAdornment';
import TextField from '@mui/material/TextField';
import { useSettings } from '../../../stores/settings';

export interface M3TextFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'size' | 'color'
> {
  id: string;
  label: string;
  hint?: string;
  errorText?: string | null;
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
  hideLabel?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  forceM3?: boolean;
}

/** Unified Material Design 3 outlined text field with label, supporting text, error state, and adornments. */
export function M3TextField({
  id,
  label,
  hint,
  errorText,
  leadingIcon,
  trailingIcon,
  hideLabel = false,
  inputRef,
  forceM3 = false,
  className = '',
  ...rest
}: M3TextFieldProps) {
  const isM3 = useSettings((s) => s.uiStyle === 'm3') || forceM3;

  if (!isM3) {
    return (
      <div className={`field${className ? ` ${className}` : ''}`}>
        <label htmlFor={id} className={hideLabel ? 'visually-hidden' : undefined}>
          {label}
        </label>
        {hint && (
          <p className="field__hint" id={`${id}-hint`}>
            {hint}
          </p>
        )}
        <input
          ref={inputRef}
          id={id}
          aria-invalid={errorText ? true : undefined}
          aria-describedby={
            [hint ? `${id}-hint` : '', errorText ? `${id}-error` : ''].filter(Boolean).join(' ') ||
            undefined
          }
          {...rest}
        />
        {errorText && (
          <p className="field__error" id={`${id}-error`}>
            {errorText}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className={`field m3-textfield-field${className ? ` ${className}` : ''}`}>
      <label htmlFor={id} className={hideLabel ? 'visually-hidden' : 'm3-field-label'}>
        {label}
      </label>
      <TextField
        id={id}
        fullWidth
        size="small"
        variant="outlined"
        inputRef={inputRef}
        error={Boolean(errorText)}
        helperText={errorText || hint || undefined}
        value={rest.value}
        defaultValue={rest.defaultValue}
        placeholder={rest.placeholder}
        type={rest.type}
        disabled={rest.disabled}
        required={rest.required}
        autoComplete={rest.autoComplete}
        onChange={rest.onChange}
        slotProps={{
          htmlInput: {
            'aria-label': hideLabel ? label : undefined,
            'aria-invalid': errorText ? true : undefined,
            'data-tutor-input': (rest as Record<string, unknown>)['data-tutor-input'],
          },
          input: {
            startAdornment: leadingIcon ? (
              <InputAdornment position="start">{leadingIcon}</InputAdornment>
            ) : undefined,
            endAdornment: trailingIcon ? (
              <InputAdornment position="end">{trailingIcon}</InputAdornment>
            ) : undefined,
          },
        }}
      />
    </div>
  );
}
