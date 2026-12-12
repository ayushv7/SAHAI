import type { ReactNode } from 'react';
import Slider from '@mui/material/Slider';
import { useSettings } from '../../../stores/settings';

export interface M3SliderProps {
  id: string;
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  marks?: boolean;
  disabled?: boolean;
  valueText?: (value: number) => string;
  onChange: (value: number) => void;
  forceM3?: boolean;
}

/**
 * Deliberately styled Material Design 3 slider (discrete stop marks, thick rounded track,
 * accessible pill thumb, keyboard arrows, and value announcements) replacing native range inputs.
 */
export function M3Slider({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  marks = true,
  disabled = false,
  valueText,
  onChange,
  forceM3 = false,
}: M3SliderProps) {
  const isM3 = useSettings((s) => s.uiStyle === 'm3') || forceM3;

  return (
    <div className="field m3-slider-field">
      <div className="m3-slider-field__head">
        <label id={`${id}-label`} htmlFor={id}>
          {label}
        </label>
        <span className="m3-slider-field__val" aria-hidden="true">
          {valueText ? valueText(value) : `${value}/${max}`}
        </span>
      </div>
      {!isM3 ? (
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-valuetext={valueText ? valueText(value) : undefined}
          onChange={(e) => {
            onChange(Number(e.target.value));
          }}
        />
      ) : (
        <div className="m3-slider-wrap">
          <Slider
            value={value}
            min={min}
            max={max}
            step={step}
            marks={marks}
            disabled={disabled}
            valueLabelDisplay="auto"
            aria-labelledby={`${id}-label`}
            getAriaValueText={valueText}
            onChange={(_e, next) => {
              if (typeof next === 'number') onChange(next);
            }}
            slotProps={{
              input: {
                id,
                'aria-labelledby': `${id}-label`,
              },
            }}
          />
        </div>
      )}
    </div>
  );
}
