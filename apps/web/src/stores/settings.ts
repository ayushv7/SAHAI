import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type { AdaptiveHistoryItem, AdaptiveProperty, SensoryLevel } from '@saha/shared';
import type { SupportId } from '../lib/alo';
import type { PathwayId } from '../lib/pathways';
import type { MotionSetting } from '../lib/motion';
import type { ThemeSetting } from '@saha/ui/theme';

export type TextSize = 'standard' | 'large' | 'x-large';
export type Contrast = 'standard' | 'high';
export type Spacing = 'standard' | 'wide';
export type ReadingWidth = 'narrow' | 'standard' | 'wide';
export type CaptionSize = 'standard' | 'large' | 'x-large';
export type LessonMode = 'listen' | 'captions' | 'concept' | 'steps';
export type UiStyle = 'classic' | 'm3';
export type M3Palette = 'brand' | 'neutral' | 'indigo' | 'terracotta';
export type DiagramAnalysisMode = 'local' | 'cloud';

export interface SensoryDirections {
  text: -1 | 1;
  highlight: -1 | 1;
  contrast: -1 | 1;
}

/** Everything SAHA knows about how this learner likes to learn, saved on this device only. */
export interface LearnerProfile {
  /** Chosen at first visit; combinable, changeable any time, never a diagnosis. */
  pathways: PathwayId[];
  /** True once the learner has answered or skipped "How do you learn best?". */
  onboarded: boolean;
  /** Manual on/off choices that win over ALO's rules ("saved" level). */
  overrides: Partial<Record<SupportId, boolean>>;
  /** Choices for one chapter only, by chapter id; they win over saved ones there. */
  lessonOverrides: Record<string, Partial<Record<SupportId, boolean>>>;
  textSize: TextSize;
  contrast: Contrast;
  spacing: Spacing;
  readingWidth: ReadingWidth;
  captionSize: CaptionSize;
  /** Granular adaptive sensory comfort levels (1..5), calibrated from profile & check-ins. */
  textLevel: SensoryLevel;
  highlightLevel: SensoryLevel;
  contrastLevel: SensoryLevel;
  adaptiveCheckinEnabled: boolean;
  adaptiveCheckinIntervalS: number;
  sensoryDirections: SensoryDirections;
  sensorySettled: Record<AdaptiveProperty, boolean>;
  sensoryHistory: AdaptiveHistoryItem[];
  /** Dyslexia-friendly display: wider spacing, shorter lines, no ruled lines. */
  dyslexia: boolean;
  /** Show read-aloud controls (text to speech) across the app. */
  readAloud: boolean;
  /** Automatically read analyzed diagram explanations when scrolling them into view. */
  autoNarrateDiagramsOnScroll: boolean;
  speechRate: number;
  /** SpeechSynthesisVoice.voiceURI, or null for the browser default. */
  voiceURI: string | null;
  /** Null: the view ALO picks from the pathways. */
  lessonMode: LessonMode | null;
  /** Pre-written tutor answers appear word by word at reading pace (off with reduced motion). */
  typeOutAnswers: boolean;
  /** Motion: auto follows the device and pathways; full, reduced or off are the learner's choice. */
  motion: MotionSetting;
  /** Light or dark paper; System follows the device. */
  theme: ThemeSetting;
  /** Optional Google Material Design 3 application-wide interface style. */
  uiStyle: UiStyle;
  /** Material Design 3 curated tonal palette when Material 3 is enabled. */
  m3Palette: M3Palette;
  /** Default diagram analysis mode selected in the student profile menu. */
  diagramAnalysisMode: DiagramAnalysisMode;
  /** Explicit student consent to send selected diagram crops (not full PDFs) to Cloud AI. */
  diagramCloudConsent: boolean;
  /** Optional opt-in to run cloud inference automatically on scroll when cloud mode + consent are active. */
  diagramCloudAutoAnalyze: boolean;
  /** Sign language for the experimental sign view; null follows the school's setting. */
  signLanguage: 'isl' | 'asl' | null;
}

/** Kept for the many components that read display and speech settings. */
export type Settings = LearnerProfile;

export type DisplaySettings = Pick<
  LearnerProfile,
  | 'textSize'
  | 'contrast'
  | 'spacing'
  | 'readingWidth'
  | 'captionSize'
  | 'dyslexia'
  | 'textLevel'
  | 'highlightLevel'
  | 'contrastLevel'
  | 'uiStyle'
  | 'm3Palette'
>;

interface ProfileStore extends LearnerProfile {
  update: (patch: Partial<LearnerProfile>) => void;
  /** Resets display and lesson settings; keeps the chosen pathways. */
  reset: () => void;
}

export const SPEECH_RATES = [0.75, 1, 1.25, 1.5] as const;

export const defaultProfile: LearnerProfile = {
  pathways: [],
  onboarded: false,
  overrides: {},
  lessonOverrides: {},
  textSize: 'standard',
  contrast: 'standard',
  spacing: 'standard',
  readingWidth: 'standard',
  captionSize: 'standard',
  textLevel: 2,
  highlightLevel: 3,
  contrastLevel: 2,
  adaptiveCheckinEnabled: true,
  adaptiveCheckinIntervalS: 15,
  sensoryDirections: { text: 1, highlight: -1, contrast: 1 },
  sensorySettled: { text: false, highlight: false, contrast: false },
  sensoryHistory: [],
  dyslexia: false,
  readAloud: false,
  autoNarrateDiagramsOnScroll: false,
  speechRate: 1,
  voiceURI: null,
  lessonMode: null,
  typeOutAnswers: true,
  motion: 'auto',
  theme: 'system',
  uiStyle: 'classic',
  m3Palette: 'brand',
  diagramAnalysisMode: 'local',
  diagramCloudConsent: false,
  diagramCloudAutoAnalyze: false,
  signLanguage: null,
};

const PROFILE_KEY = 'saha.profile';
/** Where settings lived before the LearnerProfile (P0–P6). */
const LEGACY_KEY = 'saha.settings';

/** Reads the profile, or, on first run after the upgrade, the old settings to migrate them. */
export const profileStorage: StateStorage = {
  getItem: (name) => localStorage.getItem(name) ?? localStorage.getItem(LEGACY_KEY),
  setItem: (name, value) => {
    localStorage.setItem(name, value);
    localStorage.removeItem(LEGACY_KEY);
  },
  removeItem: (name) => {
    localStorage.removeItem(name);
  },
};

/** Maps chosen learning pathways into tailored initial sensory starting comfort points. */
export function recommendedSensoryForPathways(
  pathways: readonly PathwayId[],
): Pick<
  LearnerProfile,
  'textLevel' | 'highlightLevel' | 'contrastLevel' | 'textSize' | 'contrast' | 'sensoryDirections'
> {
  const hasLowVision = pathways.includes('low-vision');
  const hasFocus = pathways.includes('focus');
  const hasReading = pathways.includes('reading');

  const textLevel: SensoryLevel = hasLowVision ? 4 : hasFocus || hasReading ? 3 : 2;
  const highlightLevel: SensoryLevel = hasLowVision ? 4 : hasFocus ? 2 : 3;
  const contrastLevel: SensoryLevel = hasLowVision ? 4 : 2;

  return {
    textLevel,
    highlightLevel,
    contrastLevel,
    textSize: textLevel >= 3 ? 'large' : 'standard',
    contrast: 'standard',
    sensoryDirections: {
      text: hasLowVision ? 1 : 1,
      highlight: hasLowVision ? 1 : -1,
      contrast: hasLowVision ? 1 : hasFocus ? -1 : 1,
    },
  };
}

export function sensoryPropertyOrderForPathways(
  pathways: readonly PathwayId[],
): AdaptiveProperty[] {
  if (pathways.includes('focus')) return ['contrast', 'highlight', 'text'];
  if (pathways.includes('low-vision')) return ['text', 'contrast', 'highlight'];
  if (pathways.includes('reading')) return ['highlight', 'text', 'contrast'];
  return ['text', 'highlight', 'contrast'];
}

function normalizeUpdatePatch(
  prev: ProfileStore,
  patch: Partial<LearnerProfile>,
): Partial<LearnerProfile> {
  const next: Partial<LearnerProfile> = { ...patch };

  // Seed initial sensory comfort points when pathways are chosen and learner has not manually customized them yet.
  if (patch.pathways && prev.sensoryHistory.length === 0 && patch.textLevel === undefined) {
    Object.assign(next, recommendedSensoryForPathways(patch.pathways));
  }

  // Keep discrete TextSize / Contrast controls synchronized with 1..5 sensory levels.
  if (patch.textSize !== undefined && patch.textLevel === undefined) {
    next.textLevel = patch.textSize === 'x-large' ? 5 : patch.textSize === 'large' ? 3 : 2;
  } else if (patch.textLevel !== undefined && patch.textSize === undefined) {
    next.textSize = patch.textLevel >= 5 ? 'x-large' : patch.textLevel >= 3 ? 'large' : 'standard';
  }

  if (patch.contrast !== undefined && patch.contrastLevel === undefined) {
    next.contrastLevel = patch.contrast === 'high' ? 5 : 2;
  } else if (patch.contrastLevel !== undefined && patch.contrast === undefined) {
    next.contrast = patch.contrastLevel === 5 ? 'high' : 'standard';
  }

  return next;
}

/** Version 1 was the settings store; version 4 adds granular sensory check-in fields cleanly. */
export function migrateProfile(persisted: unknown, version: number): LearnerProfile {
  const state = typeof persisted === 'object' && persisted !== null ? persisted : {};
  const merged: LearnerProfile = { ...defaultProfile, ...state };
  if (version < 2 && merged.lessonMode === 'listen') merged.lessonMode = null;
  if (version < 4) {
    merged.textLevel =
      merged.textSize === 'x-large'
        ? 5
        : merged.textSize === 'large'
          ? 3
          : defaultProfile.textLevel;
    merged.contrastLevel = merged.contrast === 'high' ? 5 : defaultProfile.contrastLevel;
  }
  if (version < 5) {
    const rawStyle = merged.uiStyle as string;
    const rawPalette = merged.m3Palette as string;
    if (rawStyle !== 'm3' && rawStyle !== 'classic') {
      merged.uiStyle = 'classic';
    }
    if (
      rawPalette !== 'brand' &&
      rawPalette !== 'neutral' &&
      rawPalette !== 'indigo' &&
      rawPalette !== 'terracotta'
    ) {
      merged.m3Palette = 'brand';
    }
  }
  if (version < 6) {
    const rawMode = merged.diagramAnalysisMode as string;
    if (rawMode !== 'local' && rawMode !== 'cloud') {
      merged.diagramAnalysisMode = 'local';
    }
    if (typeof merged.diagramCloudConsent !== 'boolean') {
      merged.diagramCloudConsent = false;
    }
    if (typeof merged.diagramCloudAutoAnalyze !== 'boolean') {
      merged.diagramCloudAutoAnalyze = false;
    }
  }
  return merged;
}

export const useSettings = create<ProfileStore>()(
  persist(
    (set, get) => ({
      ...defaultProfile,
      update: (patch) => {
        set(normalizeUpdatePatch(get(), patch));
      },
      reset: () => {
        set(({ pathways, onboarded }) => ({
          ...defaultProfile,
          ...recommendedSensoryForPathways(pathways),
          pathways,
          onboarded,
        }));
      },
    }),
    {
      name: PROFILE_KEY,
      version: 6,
      storage: createJSONStorage(() => profileStorage),
      migrate: migrateProfile,
    },
  ),
);

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === PROFILE_KEY || event.key === LEGACY_KEY) {
      void useSettings.persist.rehydrate();
    }
  });
}

/** Allows external helpers (voice commands, adaptive checks) to patch profile settings safely. */
export function applySettingsPatch(patch: Record<string, string | number | boolLike>): void {
  const clean: Partial<LearnerProfile> = {};
  if (typeof patch.textLevel === 'number' && patch.textLevel >= 1 && patch.textLevel <= 5) {
    clean.textLevel = Math.round(patch.textLevel) as SensoryLevel;
  }
  if (
    typeof patch.highlightLevel === 'number' &&
    patch.highlightLevel >= 1 &&
    patch.highlightLevel <= 5
  ) {
    clean.highlightLevel = Math.round(patch.highlightLevel) as SensoryLevel;
  }
  if (
    typeof patch.contrastLevel === 'number' &&
    patch.contrastLevel >= 1 &&
    patch.contrastLevel <= 5
  ) {
    clean.contrastLevel = Math.round(patch.contrastLevel) as SensoryLevel;
  }
  if (patch.theme === 'light' || patch.theme === 'dark' || patch.theme === 'system') {
    clean.theme = patch.theme;
  }
  if (patch.spacing === 'standard' || patch.spacing === 'wide') {
    clean.spacing = patch.spacing;
  }
  if (typeof patch.readAloud === 'boolean') {
    clean.readAloud = patch.readAloud;
  }
  if (patch.uiStyle === 'classic' || patch.uiStyle === 'm3') {
    clean.uiStyle = patch.uiStyle;
  }
  if (
    patch.m3Palette === 'brand' ||
    patch.m3Palette === 'neutral' ||
    patch.m3Palette === 'indigo' ||
    patch.m3Palette === 'terracotta'
  ) {
    clean.m3Palette = patch.m3Palette;
  }
  if (Object.keys(clean).length > 0) {
    useSettings.getState().update(clean);
  }
}

type boolLike = boolean;

/** The learner profile; the same store as useSettings. */
export const useProfile = useSettings;

/** Mirrors display and sensory comfort settings onto <html> data attributes, which tokens.css & m3.css read. */
export function applySettings(settings: DisplaySettings, root: HTMLElement): void {
  root.dataset.textSize = settings.textSize;
  root.dataset.contrast = settings.contrast;
  root.dataset.spacing = settings.spacing;
  root.dataset.readingWidth = settings.readingWidth;
  root.dataset.captionSize = settings.captionSize;
  root.dataset.dyslexia = String(settings.dyslexia);
  root.dataset.sensoryText = String(settings.textLevel);
  root.dataset.sensoryHighlight = String(settings.highlightLevel);
  root.dataset.sensoryContrast = String(settings.contrastLevel);
  root.dataset.uiStyle = settings.uiStyle;
  root.dataset.m3Palette = settings.m3Palette;
}
