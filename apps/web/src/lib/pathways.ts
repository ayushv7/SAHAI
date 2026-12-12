/** The five learning pathways: labelled by need, with the disability named underneath. */
export type PathwayId = 'non-visual' | 'low-vision' | 'deaf-hoh' | 'reading' | 'focus';

export interface Tool {
  name: string;
  section: 'Classroom' | 'Self-Learning';
  what: string;
  /** Deep link into the section; `{chapter}` is replaced with a chapter id. */
  tryHref: string;
}

export interface Pathway {
  id: PathwayId;
  label: string;
  /** Who it is designed with in mind. Never a diagnosis; anyone can choose any pathway. */
  condition: string;
  summary: string;
  tools: Tool[];
}

export const PATHWAYS: Pathway[] = [
  {
    id: 'non-visual',
    label: 'Non-visual',
    condition: 'Blind',
    summary:
      'Everything by ear and keyboard: lessons read aloud, diagrams by sound, quizzes spoken.',
    tools: [
      {
        name: 'Spoken captions',
        section: 'Classroom',
        what: 'Each finished line of the lesson is read out by your screen reader.',
        tryHref: '/classroom',
      },
      {
        name: 'Shared files',
        section: 'Classroom',
        what: 'The teacher’s chapter files, as accessible text and downloads.',
        tryHref: '/classroom',
      },
      {
        name: 'Listen view',
        section: 'Self-Learning',
        what: 'The chapter in reading order, with Play, Pause and Next.',
        tryHref: '/learn/{chapter}#lesson',
      },
      {
        name: 'DiagramVoice',
        section: 'Self-Learning',
        what: 'Follow a circuit with the arrow keys; every part is spoken and placed in sound.',
        tryHref: '/learn/{chapter}#diagrams',
      },
      {
        name: 'Audio quiz',
        section: 'Self-Learning',
        what: 'Questions and options are read aloud; answer with keys 1 to 4.',
        tryHref: '/learn/{chapter}/quiz',
      },
      {
        name: 'Voice question',
        section: 'Self-Learning',
        what: 'Ask the tutor out loud when online; typing always works.',
        tryHref: '/learn/{chapter}#tutor',
      },
    ],
  },
  {
    id: 'low-vision',
    label: 'Low vision',
    condition: 'Partial sight',
    summary: 'Bigger, bolder and zoomable, without losing your place.',
    tools: [
      {
        name: 'Large captions',
        section: 'Classroom',
        what: 'High-contrast captions in large type, with zoom buttons.',
        tryHref: '/classroom',
      },
      {
        name: 'VisionAdapt magnifier',
        section: 'Self-Learning',
        what: 'Shows the paragraph you are on, much larger, while the page stays in view.',
        tryHref: '/learn/{chapter}#lesson',
      },
      {
        name: 'Diagram zoom',
        section: 'Self-Learning',
        what: 'Zoom into a diagram; a small overview shows where you are.',
        tryHref: '/learn/{chapter}#diagrams',
      },
    ],
  },
  {
    id: 'deaf-hoh',
    label: 'Deaf & hard of hearing',
    condition: 'Deaf or hard of hearing',
    summary: 'See everything that is said, and notice when a question is asked.',
    tools: [
      {
        name: 'Captions first',
        section: 'Classroom',
        what: 'Captions fill the screen as the main view.',
        tryHref: '/classroom',
      },
      {
        name: 'Question alert',
        section: 'Classroom',
        what: 'A visual alert when the teacher asks the class a question.',
        tryHref: '/classroom',
      },
      {
        name: 'ISL clip slot',
        section: 'Classroom',
        what: 'Space for pre-recorded Indian Sign Language clips, where a school has them.',
        tryHref: '/classroom',
      },
      {
        name: 'Transcript first',
        section: 'Self-Learning',
        what: 'Class transcripts open first, large and searchable.',
        tryHref: '/learn/{chapter}#lesson',
      },
      {
        name: 'Text tutor',
        section: 'Self-Learning',
        what: 'Ask questions in writing and get answers with sources.',
        tryHref: '/learn/{chapter}#tutor',
      },
    ],
  },
  {
    id: 'reading',
    label: 'Reading',
    condition: 'Dyslexia',
    summary: 'Short chunks, key words marked, and text that follows along as it is read.',
    tools: [
      {
        name: 'Chunked captions',
        section: 'Classroom',
        what: 'Short caption lines with key terms highlighted.',
        tryHref: '/classroom',
      },
      {
        name: 'ConceptFlow',
        section: 'Self-Learning',
        what: 'The chapter one idea at a time, highlighted as it is read aloud.',
        tryHref: '/learn/{chapter}#lesson',
      },
      {
        name: 'Simpler answers',
        section: 'Self-Learning',
        what: 'Tutor answers start in the simpler style.',
        tryHref: '/learn/{chapter}#tutor',
      },
    ],
  },
  {
    id: 'focus',
    label: 'Focus & sensory',
    condition: 'ADHD, autism',
    summary: 'One thing at a time, calm screens, and clear checkpoints.',
    tools: [
      {
        name: 'One line at a time',
        section: 'Classroom',
        what: 'Only the current caption, with a “Now” marker and no motion.',
        tryHref: '/classroom',
      },
      {
        name: 'Step by step',
        section: 'Self-Learning',
        what: 'One section of the chapter at a time, with checkpoints.',
        tryHref: '/learn/{chapter}#lesson',
      },
      {
        name: 'Short quiz',
        section: 'Self-Learning',
        what: 'Three questions, starting with what to revise.',
        tryHref: '/learn/{chapter}/quiz',
      },
    ],
  },
];

export function pathwayById(id: string): Pathway | undefined {
  return PATHWAYS.find((p) => p.id === id);
}
