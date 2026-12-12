import { useId } from 'react';
import { M3Checkbox } from '../../design-system/material3/components';
import { PATHWAYS, type PathwayId } from '../../lib/pathways';

interface PathwayPickerProps {
  value: PathwayId[];
  onChange: (value: PathwayId[]) => void;
  legend: string;
}

/** Multi-select of the five pathways, each labelled by need with the disability underneath. */
export function PathwayPicker({ value, onChange, legend }: PathwayPickerProps) {
  const id = useId();
  return (
    <fieldset className="pathway-picker" aria-describedby={`${id}-hint`}>
      <legend>{legend}</legend>
      <p className="field__hint" id={`${id}-hint`}>
        Pick any that help, or none. You can change them any time in Profile. This is not a
        diagnosis, and your choice stays on this device.
      </p>
      <div className="pathway-picker__options">
        {PATHWAYS.map((p) => {
          const checked = value.includes(p.id);
          return (
            <div key={p.id} className="pathway-option">
              <M3Checkbox
                checked={checked}
                label={
                  <span style={{ display: 'grid', gap: '2px' }}>
                    <span className="pathway-option__label">{p.label}</span>
                    <span className="pathway-option__condition">{p.condition}</span>
                    <span className="pathway-option__summary">{p.summary}</span>
                  </span>
                }
                onChange={(nextChecked) => {
                  onChange(nextChecked ? [...value, p.id] : value.filter((v) => v !== p.id));
                }}
              />
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
