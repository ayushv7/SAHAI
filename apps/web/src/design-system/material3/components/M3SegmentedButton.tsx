import CheckRounded from '@mui/icons-material/CheckRounded';

export interface M3SegmentOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface M3SegmentedButtonProps<T extends string = string> {
  label: string;
  value: T;
  options: readonly M3SegmentOption<T>[];
  onChange: (value: T) => void;
}

/**
 * Material Design 3 segmented button bar with checkmark active indicator
 * and full keyboard + screen-reader selection support.
 */
export function M3SegmentedButton<T extends string = string>({
  label,
  value,
  options,
  onChange,
}: M3SegmentedButtonProps<T>) {
  return (
    <div className="m3-segmented" role="group" aria-label={label}>
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            className={`m3-segmented__btn${selected ? ' is-selected' : ''}`}
            aria-pressed={selected}
            disabled={opt.disabled}
            onClick={() => {
              onChange(opt.value);
            }}
          >
            {selected && <CheckRounded sx={{ fontSize: 16 }} aria-hidden="true" />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
