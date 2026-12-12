import { useId } from 'react';
import { M3Radio } from '../../design-system/material3/components';
import { useSettings, type LessonMode } from '../../stores/settings';
import { useAnnouncer } from '../../stores/announcer';

const MODES: { value: LessonMode; label: string; announcement: string }[] = [
  {
    value: 'listen',
    label: 'Listen',
    announcement: 'Listen view. Chapter text first, with read-aloud controls.',
  },
  {
    value: 'captions',
    label: 'Captions and transcripts',
    announcement: 'Captions view. Class transcripts first, in large text.',
  },
  { value: 'concept', label: 'ConceptFlow', announcement: 'ConceptFlow. One idea at a time.' },
  { value: 'steps', label: 'Step by step', announcement: 'Step by step. One section at a time.' },
];

/** Lesson view tabs. `value` is the view in use: the learner's choice or ALO's. */
export function ModeSwitch({ value }: { value: LessonMode }) {
  const id = useId();
  const update = useSettings((s) => s.update);
  const announce = useAnnouncer((s) => s.announce);
  return (
    <fieldset className="mode-switch">
      <legend>Lesson view</legend>
      <div className="choice-list">
        {MODES.map((m) => (
          <M3Radio
            key={m.value}
            name={id}
            value={m.value}
            label={m.label}
            checked={value === m.value}
            onChange={() => {
              update({ lessonMode: m.value });
              announce(m.announcement);
            }}
          />
        ))}
      </div>
    </fieldset>
  );
}
