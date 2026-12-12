import { useEffect, useId, useState } from 'react';
import {
  M3Button,
  M3Checkbox,
  M3Radio,
  M3Select,
  M3Slider,
} from '../design-system/material3/components';
import { getSpeechEngine } from '../lib/speech/useReadAloud';
import type { VoiceOption } from '../lib/speech/engine';
import { SPEECH_RATES, useSettings, type LessonMode, type Settings } from '../stores/settings';
import { useAnnouncer } from '../stores/announcer';
import { AppearanceSettings } from './AppearanceSettings';

type ChoiceKey = 'textSize' | 'contrast' | 'spacing' | 'readingWidth' | 'captionSize' | 'theme';

interface Choice<K extends ChoiceKey> {
  key: K;
  legend: string;
  hint?: string;
  options: { value: Settings[K]; label: string }[];
}

const SIZES = [
  { value: 'standard', label: 'Standard' },
  { value: 'large', label: 'Large' },
  { value: 'x-large', label: 'Extra large' },
] as const;

const textSize: Choice<'textSize'> = { key: 'textSize', legend: 'Text size', options: [...SIZES] };
const captionSize: Choice<'captionSize'> = {
  key: 'captionSize',
  legend: 'Caption size',
  hint: 'Live captions, on top of the text size.',
  options: [...SIZES],
};
const theme: Choice<'theme'> = {
  key: 'theme',
  legend: 'Theme',
  options: [
    { value: 'system', label: 'Same as this device' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
  ],
};
const contrast: Choice<'contrast'> = {
  key: 'contrast',
  legend: 'Contrast',
  options: [
    { value: 'standard', label: 'Standard' },
    { value: 'high', label: 'High' },
  ],
};
const spacing: Choice<'spacing'> = {
  key: 'spacing',
  legend: 'Text spacing',
  options: [
    { value: 'standard', label: 'Standard' },
    { value: 'wide', label: 'Wide' },
  ],
};
const readingWidth: Choice<'readingWidth'> = {
  key: 'readingWidth',
  legend: 'Reading width',
  options: [
    { value: 'narrow', label: 'Focused (52 ch)' },
    { value: 'standard', label: 'Standard (70 ch)' },
    { value: 'wide', label: 'Wide (88 ch)' },
  ],
};
function RadioGroup<K extends ChoiceKey>({ choice }: { choice: Choice<K> }) {
  const id = useId();
  const current = useSettings((s) => s[choice.key]);
  const update = useSettings((s) => s.update);
  return (
    <fieldset className="field" aria-describedby={choice.hint ? `${id}-hint` : undefined}>
      <legend>{choice.legend}</legend>
      {choice.hint && (
        <p className="field__hint" id={`${id}-hint`}>
          {choice.hint}
        </p>
      )}
      <div className="choice-list">
        {choice.options.map((option) => (
          <M3Radio
            key={option.value}
            name={id}
            value={option.value}
            label={option.label}
            checked={current === option.value}
            onChange={() => {
              update({ [choice.key]: option.value });
            }}
          />
        ))}
      </div>
    </fieldset>
  );
}

function useVoices(): VoiceOption[] {
  const engine = getSpeechEngine();
  const [voices, setVoices] = useState(engine.voices);
  useEffect(
    () =>
      engine.onVoicesChanged(() => {
        setVoices(engine.voices());
      }),
    [engine],
  );
  return voices;
}

function DyslexiaSetting() {
  const dyslexia = useSettings((s) => s.dyslexia);
  const update = useSettings((s) => s.update);
  return (
    <fieldset className="field">
      <legend>Reading profile</legend>
      <div className="choice-list">
        <M3Checkbox
          checked={dyslexia}
          label="Dyslexia-friendly"
          onChange={(checked) => {
            update({ dyslexia: checked });
          }}
        />
      </div>
      <p className="field__hint">Wider spacing, shorter lines and no ruled lines.</p>
    </fieldset>
  );
}

const LESSON_VIEWS: { value: LessonMode | ''; label: string }[] = [
  { value: '', label: 'Automatic, from my pathways' },
  { value: 'listen', label: 'Listen (screen reader and read aloud)' },
  { value: 'captions', label: 'Captions and transcripts' },
  { value: 'concept', label: 'ConceptFlow (one idea at a time)' },
  { value: 'steps', label: 'Step by step' },
];

/** Which sign language the experimental sign view uses; by default, the school's choice. */
function SignLanguageSetting() {
  const id = useId();
  const signLanguage = useSettings((s) => s.signLanguage);
  const update = useSettings((s) => s.update);
  return (
    <M3Select
      id={`${id}-sign`}
      label="Sign language for the experimental sign view"
      value={signLanguage ?? ''}
      options={[
        { value: '', label: 'School default' },
        { value: 'isl', label: 'Indian Sign Language (ISL)' },
        { value: 'asl', label: 'American Sign Language (ASL)' },
      ]}
      onChange={(value) => {
        update({ signLanguage: value === 'isl' || value === 'asl' ? value : null });
      }}
    />
  );
}

function LessonViewSetting() {
  const id = useId();
  const lessonMode = useSettings((s) => s.lessonMode);
  const update = useSettings((s) => s.update);
  return (
    <M3Select
      id={`${id}-view`}
      label="Lesson view"
      hint="How chapters open. You can switch on the chapter page too."
      value={lessonMode ?? ''}
      options={LESSON_VIEWS.map((v) => ({ value: v.value, label: v.label }))}
      onChange={(value) => {
        update({ lessonMode: value === '' ? null : (value as LessonMode) });
      }}
    />
  );
}

function TypeOutSetting() {
  const typeOutAnswers = useSettings((s) => s.typeOutAnswers);
  const update = useSettings((s) => s.update);
  return (
    <fieldset className="field">
      <legend>Tutor answers</legend>
      <div className="choice-list">
        <M3Checkbox
          checked={typeOutAnswers}
          label="Type answers out at reading pace"
          onChange={(checked) => {
            update({ typeOutAnswers: checked });
          }}
        />
      </div>
      <p className="field__hint">
        Answers always appear at once if your device asks for reduced motion.
      </p>
    </fieldset>
  );
}

function ReadAloudSettings() {
  const id = useId();
  const engine = getSpeechEngine();
  const voices = useVoices();
  const { readAloud, speechRate, voiceURI, update } = useSettings();
  const [testError, setTestError] = useState<string | null>(null);

  return (
    <fieldset className="field">
      <legend>Read aloud</legend>
      {!engine.supported ? (
        <p className="field__error">This browser cannot read text aloud.</p>
      ) : (
        <>
          <div className="choice-list">
            <M3Checkbox
              checked={readAloud}
              label="Show read-aloud controls on lessons and tutor answers"
              onChange={(checked) => {
                update({ readAloud: checked });
              }}
            />
          </div>
          <M3Select
            id={`${id}-rate`}
            label="Speed"
            value={String(speechRate)}
            options={SPEECH_RATES.map((rate) => ({
              value: String(rate),
              label: rate === 1 ? 'Normal' : `${rate}×`,
            }))}
            onChange={(val) => {
              update({ speechRate: Number(val) });
            }}
          />
          <M3Select
            id={`${id}-voice`}
            label="Voice"
            value={voiceURI ?? ''}
            options={[
              { value: '', label: 'Browser default' },
              ...voices.map((voice) => ({ value: voice.uri, label: voice.label })),
            ]}
            onChange={(val) => {
              update({ voiceURI: val || null });
            }}
          />
          <div>
            <M3Button
              variant="tonal"
              onClick={() => {
                setTestError(null);
                engine.speak('This is how lessons will sound.', {
                  rate: speechRate,
                  voiceURI,
                  onEnd: () => undefined,
                  onError: setTestError,
                });
              }}
            >
              Test voice
            </M3Button>
            {testError && <p className="field__error">{testError}</p>}
          </div>
        </>
      )}
    </fieldset>
  );
}

function AdaptiveSensorySettings() {
  const id = useId();
  const textLevel = useSettings((s) => s.textLevel);
  const highlightLevel = useSettings((s) => s.highlightLevel);
  const contrastLevel = useSettings((s) => s.contrastLevel);
  const adaptiveCheckinEnabled = useSettings((s) => s.adaptiveCheckinEnabled);
  const update = useSettings((s) => s.update);
  const announce = useAnnouncer((s) => s.announce);

  return (
    <fieldset className="field">
      <legend>Adaptive sensory comfort (1–5)</legend>
      <p className="field__hint">
        SAHA checks every 15 seconds while you study and adjusts text, highlight, and contrast from
        your profile and ratings.
      </p>
      <div className="sensory-sliders">
        <M3Slider
          id={`${id}-text-lvl`}
          label={`Text scale level (${textLevel}/5)`}
          min={1}
          max={5}
          step={1}
          value={textLevel}
          onChange={(val) => {
            update({ textLevel: val as 1 | 2 | 3 | 4 | 5 });
          }}
        />
        <M3Slider
          id={`${id}-hl-lvl`}
          label={`Highlight emphasis (${highlightLevel}/5)`}
          min={1}
          max={5}
          step={1}
          value={highlightLevel}
          onChange={(val) => {
            update({ highlightLevel: val as 1 | 2 | 3 | 4 | 5 });
          }}
        />
        <M3Slider
          id={`${id}-con-lvl`}
          label={`Contrast & glare (${contrastLevel}/5)`}
          min={1}
          max={5}
          step={1}
          value={contrastLevel}
          onChange={(val) => {
            update({ contrastLevel: val as 1 | 2 | 3 | 4 | 5 });
          }}
        />
      </div>
      <div className="choice-list">
        <M3Checkbox
          checked={adaptiveCheckinEnabled}
          label="Ask comfort check-ins every 15 seconds during lessons"
          onChange={(checked) => {
            update({ adaptiveCheckinEnabled: checked });
          }}
        />
      </div>
      <div className="button-row">
        <M3Button
          variant="tonal"
          compact
          onClick={() => {
            update({
              adaptiveCheckinEnabled: true,
              sensorySettled: { text: false, highlight: false, contrast: false },
            });
            window.dispatchEvent(new CustomEvent('saha:open-comfort-checkin'));
            announce('Opened comfort check-in.');
          }}
        >
          Check comfort now
        </M3Button>
      </div>
    </fieldset>
  );
}

/** Site-wide settings. Changes apply immediately and persist on this device. */
export function SettingsPanel({ headingLevel = 2 }: { headingLevel?: 2 | 3 }) {
  const id = useId();
  const reset = useSettings((s) => s.reset);
  const announce = useAnnouncer((s) => s.announce);
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <div className="settings-panel">
      <AppearanceSettings headingLevel={headingLevel} />
      <section aria-labelledby={`${id}-display`} className="form">
        <Heading id={`${id}-display`}>Display</Heading>
        <RadioGroup choice={theme} />
        <RadioGroup choice={textSize} />
        <RadioGroup choice={contrast} />
        <DyslexiaSetting />
        <RadioGroup choice={spacing} />
        <RadioGroup choice={readingWidth} />
        <RadioGroup choice={captionSize} />
        <AdaptiveSensorySettings />
      </section>
      <section aria-labelledby={`${id}-lessons`} className="form">
        <Heading id={`${id}-lessons`}>Lessons</Heading>
        <LessonViewSetting />
        <SignLanguageSetting />
        <TypeOutSetting />
        <ReadAloudSettings />
      </section>
      <div>
        <M3Button
          variant="outlined"
          onClick={() => {
            reset();
            announce('All settings reset to standard.');
          }}
        >
          Reset all settings
        </M3Button>
      </div>
    </div>
  );
}
