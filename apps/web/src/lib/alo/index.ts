/**
 * ALO, the adaptive learning orchestrator: pure, deterministic rules that turn a learner's
 * pathways, quiz mastery, connectivity and device into the supports to switch on, each with the
 * reasons shown in "Why this is on". A manual override always wins.
 */
import type { PathwayId } from '../pathways';

export type SupportId =
  | 'announce-lines'
  | 'read-aloud'
  | 'diagram-voice'
  | 'audio-quiz'
  | 'voice-question'
  | 'large-captions'
  | 'caption-zoom'
  | 'vision-adapt'
  | 'captions-primary'
  | 'question-alert'
  | 'isl-slot'
  | 'transcript-first'
  | 'chunked-lines'
  | 'key-terms'
  | 'concept-flow'
  | 'simpler-answers'
  | 'one-line'
  | 'no-motion'
  | 'step-sections'
  | 'short-quiz'
  | 'checkpoints'
  | 'large-question'
  | 'text-feedback'
  | 'chunked-questions'
  | 'reveal-options'
  | 'pointer-narration'
  | 'explore-by-touch'
  | 'sign-view';

export type Context = 'classroom' | 'chapter' | 'quiz';

interface SupportInfo {
  label: string;
  contexts: Context[];
  pathways: PathwayId[];
}

export const SUPPORTS: Record<SupportId, SupportInfo> = {
  'announce-lines': {
    label: 'Read finished caption lines to my screen reader',
    contexts: ['classroom'],
    pathways: ['non-visual'],
  },
  'read-aloud': { label: 'Read-aloud controls', contexts: ['chapter'], pathways: ['non-visual'] },
  'diagram-voice': {
    label: 'DiagramVoice shortcuts',
    contexts: ['classroom', 'chapter'],
    pathways: ['non-visual'],
  },
  'audio-quiz': {
    label: 'Audio quiz (spoken questions, keys 1–4)',
    contexts: ['quiz'],
    pathways: ['non-visual'],
  },
  'voice-question': {
    label: 'Ask the tutor by voice',
    contexts: ['chapter'],
    pathways: ['non-visual'],
  },
  'large-captions': {
    label: 'Large high-contrast captions',
    contexts: ['classroom'],
    pathways: ['low-vision'],
  },
  'caption-zoom': {
    label: 'Caption zoom buttons',
    contexts: ['classroom'],
    pathways: ['low-vision'],
  },
  'vision-adapt': {
    label: 'VisionAdapt magnifier and diagram zoom',
    contexts: ['chapter'],
    pathways: ['low-vision'],
  },
  'captions-primary': {
    label: 'Captions as the main view',
    contexts: ['classroom'],
    pathways: ['deaf-hoh'],
  },
  'question-alert': {
    label: 'Visual alert when a question is asked',
    contexts: ['classroom'],
    pathways: ['deaf-hoh'],
  },
  'isl-slot': {
    label: 'Indian Sign Language clip slot',
    contexts: ['classroom', 'chapter'],
    pathways: ['deaf-hoh'],
  },
  'transcript-first': { label: 'Transcripts first', contexts: ['chapter'], pathways: ['deaf-hoh'] },
  'chunked-lines': {
    label: 'Short, chunked caption lines',
    contexts: ['classroom'],
    pathways: ['reading'],
  },
  'key-terms': {
    label: 'Key terms highlighted',
    contexts: ['classroom', 'chapter', 'quiz'],
    pathways: ['reading'],
  },
  'concept-flow': {
    label: 'ConceptFlow reading view',
    contexts: ['chapter'],
    pathways: ['reading'],
  },
  'simpler-answers': {
    label: 'Tutor answers in the simpler style',
    contexts: ['chapter', 'quiz'],
    pathways: ['reading'],
  },
  'one-line': { label: 'One caption line at a time', contexts: ['classroom'], pathways: ['focus'] },
  'no-motion': {
    label: 'No motion',
    contexts: ['classroom', 'chapter', 'quiz'],
    pathways: ['focus'],
  },
  'step-sections': { label: 'Step-by-step sections', contexts: ['chapter'], pathways: ['focus'] },
  'short-quiz': { label: 'Short quiz (3 questions)', contexts: ['quiz'], pathways: ['focus'] },
  checkpoints: {
    label: 'Checkpoints between sections',
    contexts: ['chapter'],
    pathways: ['focus'],
  },
  'large-question': { label: 'Large question card', contexts: ['quiz'], pathways: ['low-vision'] },
  'text-feedback': {
    label: 'Written feedback with the full explanation, no sound cues',
    contexts: ['quiz'],
    pathways: ['deaf-hoh'],
  },
  'chunked-questions': {
    label: 'Questions in short chunks',
    contexts: ['quiz'],
    pathways: ['reading'],
  },
  'reveal-options': {
    label: 'One answer option at a time',
    contexts: ['quiz'],
    pathways: ['focus'],
  },
  'pointer-narration': {
    label:
      'Speak what is under the pointer (Alt+Shift+P). Turn off if you use NVDA, JAWS, VoiceOver or TalkBack.',
    contexts: ['classroom', 'chapter', 'quiz'],
    pathways: ['non-visual'],
  },
  'sign-view': {
    label: 'Experimental sign view (machine-generated) beside the captions',
    contexts: ['classroom'],
    pathways: [],
  },
  'explore-by-touch': {
    label: 'Explore by touch: drag a finger to hear items, double-tap to activate',
    contexts: ['classroom', 'chapter', 'quiz'],
    pathways: [],
  },
};

export const SUPPORT_IDS = Object.keys(SUPPORTS) as SupportId[];

export interface AloInput {
  pathways: readonly PathwayId[];
  /** Latest quiz results for the chapter; null when nothing has been answered. */
  mastery: { answered: number; correct: number; weakestTopic: string | null } | null;
  connectivity: { internet: boolean; server: boolean };
  device: {
    speechSynthesis: boolean;
    speechRecognition: boolean;
    reducedMotion: boolean;
    narrowScreen: boolean;
  };
  overrides: Partial<Record<SupportId, boolean>>;
  /** Which profile level each override came from; named in "Why this is on". */
  overrideLevels?: Partial<Record<SupportId, 'saved' | 'lesson' | 'session'>>;
  /** Block counts from the lesson's ULR summary, when known. */
  lesson?: { equations: number; figures: number; tables: number } | null;
  /** What the learner is doing right now. */
  task?: 'reading' | 'diagram' | 'quiz' | 'tutor' | 'classroom';
  /** Quick feedback in this session. */
  sessionFeedback?: { smallerChunks?: boolean };
}

const LEVEL_WORDS = { saved: '', lesson: ' for this lesson', session: ' until you close SAHA' };

export interface Support {
  id: SupportId;
  label: string;
  on: boolean;
  /** Plain-language reasons, in the order they were applied. */
  reasons: string[];
  overridden: boolean;
}

export type LessonView = 'listen' | 'captions' | 'concept' | 'steps';

const PATHWAY_NAMES: Record<PathwayId, string> = {
  'non-visual': 'Non-visual',
  'low-vision': 'Low vision',
  'deaf-hoh': 'Deaf & hard of hearing',
  reading: 'Reading',
  focus: 'Focus & sensory',
};

/** Decides every support. Same input, same output: no clocks, randomness or globals. */
export function decideSupports(input: AloInput): Support[] {
  const { pathways, mastery, connectivity, device, overrides } = input;
  return SUPPORT_IDS.map((id) => {
    const info = SUPPORTS[id];
    const reasons: string[] = [];
    let on = false;

    for (const p of info.pathways) {
      if (pathways.includes(p)) {
        on = true;
        reasons.push(`You chose the ${PATHWAY_NAMES[p]} pathway.`);
      }
    }

    // Mastery: missed questions bring in simpler answers and a short, focused quiz.
    if (mastery && mastery.answered >= 2 && mastery.correct / mastery.answered < 0.5) {
      const topic = mastery.weakestTopic ? ` on ${mastery.weakestTopic}` : '';
      if (id === 'simpler-answers' || id === 'short-quiz') {
        on = true;
        reasons.push(
          `You got ${mastery.correct} of ${mastery.answered} right${topic}, so this helps you revise.`,
        );
      }
    }

    // Device: a system preference for reduced motion always turns motion off.
    if (id === 'no-motion' && device.reducedMotion) {
      on = true;
      reasons.push('Your device asks for reduced motion.');
    }
    if (id === 'large-captions' && device.narrowScreen && pathways.includes('low-vision')) {
      reasons.push('Your screen is small, so large captions help most here.');
    }

    // Offered, never switched on for anyone: machine signing is unvalidated.
    if (id === 'sign-view' && pathways.includes('deaf-hoh')) {
      reasons.push(
        'Off until you turn it on: machine-generated signing is experimental and may be wrong.',
      );
    }

    // Hard limits: a support the device or network cannot provide stays off.
    if (
      (id === 'read-aloud' || id === 'audio-quiz' || id === 'pointer-narration') &&
      !device.speechSynthesis &&
      on
    ) {
      on = false;
      reasons.push('Off: this device cannot read text aloud. Your screen reader still can.');
    }
    if (id === 'voice-question' && on) {
      if (!device.speechRecognition) {
        on = false;
        reasons.push('Off: this browser cannot listen for questions. Type instead.');
      } else if (!connectivity.internet) {
        on = false;
        reasons.push(
          'Off while there is no internet: voice recognition in this browser is an online service. Type instead.',
        );
      }
    }

    // Content-aware: the lesson's own blocks bring in the support that makes them accessible.
    const lesson = input.lesson;
    if (lesson && lesson.equations > 0 && id === 'key-terms' && pathways.includes('non-visual')) {
      on = true;
      reasons.push('This lesson has equations, so key terms are spelled out.');
    }
    if (lesson && lesson.figures > 0) {
      if (id === 'vision-adapt' && pathways.includes('low-vision'))
        reasons.push('This lesson has figures: context zoom keeps the overview.');
      if (id === 'diagram-voice' && pathways.includes('non-visual'))
        reasons.push('This lesson has figures: DiagramVoice describes them.');
    }
    if (
      input.sessionFeedback?.smallerChunks &&
      (id === 'step-sections' || id === 'chunked-lines')
    ) {
      on = true;
      reasons.push('You asked for smaller chunks in this session.');
    }
    // Preserve the learning objective: simplified views sit beside the original text.
    if ((id === 'concept-flow' || id === 'simpler-answers') && on) {
      reasons.push('The original text stays one click away.');
    }

    // The learner has the final say.
    const override = overrides[id];
    const overridden = override !== undefined;
    if (overridden) {
      on = override;
      const level = LEVEL_WORDS[input.overrideLevels?.[id] ?? 'saved'];
      reasons.push(override ? `You turned this on${level}.` : `You turned this off${level}.`);
    }
    return { id, label: info.label, on, reasons, overridden };
  });
}

/** Supports that matter on a given screen. */
export function forContext(supports: Support[], context: Context): Support[] {
  return supports.filter((s) => SUPPORTS[s.id].contexts.includes(context));
}

export function isOn(supports: Support[], id: SupportId): boolean {
  return supports.find((s) => s.id === id)?.on ?? false;
}

/** The lesson view a chapter opens in, unless the learner picked one. Deterministic priority. */
export function lessonViewFor(supports: Support[]): LessonView {
  if (isOn(supports, 'transcript-first')) return 'captions';
  if (isOn(supports, 'concept-flow')) return 'concept';
  if (isOn(supports, 'step-sections')) return 'steps';
  return 'listen';
}
