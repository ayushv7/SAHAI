import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { animate, motion } from 'motion/react';
import { DURATION } from '../../lib/motion';
import { useMotionLevel } from '../../lib/motion/useMotionLevel';
import { chunkLine } from '../../lib/keyTerms';
import { KeyTerms } from '../KeyTerms';
import { CountUp } from '../motion/CountUp';
import { useShake } from '../motion/useShake';
import { Link } from 'react-router';
import type { Chunk, Citation, QuizQuestion } from '@saha/shared';
import { recordAttempt } from '../../lib/offline/sync';
import { uuid } from '../../lib/offline/uuid';
import { reviseNext, topicMastery } from '../../lib/quiz/mastery';
import { isCorrect } from '../../lib/quiz/scoring';
import { useAttempts } from '../../lib/quiz/useAttempts';
import { citeSentence } from '../../lib/tutor/sentences';
import { useAnnouncer } from '../../stores/announcer';
import { useSettings } from '../../stores/settings';
import { getSpeechEngine } from '../../lib/speech/useReadAloud';
import { M3Button, M3Radio } from '../../design-system/material3/components';
import { CitationChip } from '../tutor/CitationChip';
import { MasteryRings } from './MasteryRings';

/** The exact sentence on the question's page that its explanation restates. */
export function questionCitation(question: QuizQuestion, chunks: Chunk[]): Citation | null {
  const onPage = chunks.filter((c) => c.source === 'pdf' && c.page === question.page);
  const exact = citeSentence(question.explanation, onPage);
  if (exact) return exact;
  const first = onPage[0];
  return first
    ? { chunkId: first.id, source: 'pdf', page: first.page, start: 0, end: first.text.length }
    : null;
}

interface QuizRunnerProps {
  /** Read each question and its options aloud; keys 1–4 choose (ALO: Non-visual pathway). */
  audio?: boolean;
  /** Shown with the results, e.g. "Why this is on". */
  resultsExtra?: ReactNode;
  /** Low vision: a large question card. */
  large?: boolean;
  /** Deaf & hard of hearing: written feedback with the full explanation, never spoken. */
  textFeedback?: boolean;
  /** Reading: the question in short chunks, with these key terms marked (null: off). */
  chunkTerms?: readonly string[] | null;
  /** Focus & sensory: answer options appear one at a time. */
  revealOptions?: boolean;
  /** Focus & sensory: remind the learner there is no timer. */
  noTimer?: boolean;
  /** Focus & sensory: pause every 3 questions in longer quizzes. */
  checkpoints?: boolean;
  chapterId: number;
  questions: QuizQuestion[];
  /** Every question in the chapter's quiz, for mastery across topics. */
  allQuestions: QuizQuestion[];
  chunks: Chunk[];
}

export function QuizRunner({
  audio = false,
  resultsExtra = null,
  large = false,
  textFeedback = false,
  chunkTerms = null,
  revealOptions = false,
  noTimer = false,
  checkpoints = false,
  chapterId,
  questions,
  allQuestions,
  chunks,
}: QuizRunnerProps) {
  const id = useId();
  const announce = useAnnouncer((s) => s.announce);
  const attempts = useAttempts(chapterId);
  const [index, setIndex] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const [checked, setChecked] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<boolean[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const firstOption = useRef<HTMLInputElement>(null);
  const [revealed, setRevealed] = useState(revealOptions ? 1 : Number.POSITIVE_INFINITY);
  const [showHint, setShowHint] = useState(false);
  const [checkpointPaused, setCheckpointPaused] = useState(false);
  const level = useMotionLevel();
  const [cardScope, shakeCard] = useShake<HTMLElement>();
  const [buttonScope, shakeButton] = useShake<HTMLButtonElement>();
  // A correct answer: one soft green wash over the card (a fade, so Reduced keeps it).
  const celebrate = () => {
    if (level === 'off') return;
    // Theme colours, read from CSS so the wash suits light and dark paper.
    const css = getComputedStyle(document.documentElement);
    const sheet = css.getPropertyValue('--sheet').trim();
    const wash = css.getPropertyValue('--success-wash').trim();
    void animate(
      cardScope.current,
      { backgroundColor: [sheet, wash, sheet] },
      { duration: DURATION.lg / 1000 },
    );
  };
  const finished = results.length === questions.length && checked === null;
  const question = questions[index];

  // Audio quiz: speak the question and options whenever a new question appears.
  const rate = useSettings((st) => st.speechRate);
  const voiceURI = useSettings((st) => st.voiceURI);
  useEffect(() => {
    if (!audio || !question || checked !== null) return;
    const options = question.options.map((o, i) => `Option ${i + 1}: ${o}.`).join(' ');
    getSpeechEngine().speak(
      `Question ${index + 1} of ${questions.length}. ${question.prompt} ${options} Press 1 to ${question.options.length} to choose, then Enter to check.`,
      { rate, voiceURI, onEnd: () => undefined, onError: () => undefined },
    );
  }, [audio, question, checked, index, questions.length, rate, voiceURI]);

  // Audio quiz: number keys choose an option.
  useEffect(() => {
    if (!audio || !question || checked !== null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement && event.target.type === 'text') return;
      const n = Number(event.key);
      if (Number.isInteger(n) && n >= 1 && n <= question.options.length) {
        setChosen(n - 1);
        setError(null);
        getSpeechEngine().speak(`Option ${n}: ${question.options[n - 1] ?? ''}.`, {
          rate,
          voiceURI,
          onEnd: () => undefined,
          onError: () => undefined,
        });
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [audio, question, checked, rate, voiceURI]);

  // After checking, move focus to the feedback so it is read next.
  useEffect(() => {
    if (checked !== null) feedback.current?.focus();
  }, [checked]);

  // Move focus to the new question or the summary, but not on first render.
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = true;
  }, [index, finished]);

  if (finished) {
    const correct = results.filter(Boolean).length;
    const mastery = topicMastery(allQuestions, attempts);
    const recommendation = reviseNext(mastery);
    return (
      <section aria-labelledby={`${id}-done`}>
        <h2 id={`${id}-done`} tabIndex={-1} ref={heading}>
          You got <CountUp value={correct} /> of {questions.length}
        </h2>
        <p>
          Your answers are saved on this device and sync with the school server when it is
          reachable.
        </p>
        {recommendation && (
          <p className="field__hint" role="status">
            Revision recommendation: focus next on <strong>{recommendation.topic}</strong> (page{' '}
            {recommendation.page}).
          </p>
        )}
        <MasteryRings mastery={mastery} chapterId={chapterId} />
        {resultsExtra}
        <div className="button-row">
          <button
            type="button"
            className="button"
            onClick={() => {
              setResults([]);
              setIndex(0);
            }}
          >
            Try again
          </button>
          <Link to={`/learn/${chapterId}`}>Back to the chapter</Link>
        </div>
      </section>
    );
  }
  if (!question) return null;

  const check = async () => {
    if (chosen === null) {
      setError('Choose an answer first.');
      shakeButton();
      firstOption.current?.focus();
      return;
    }
    setError(null);
    const correct = isCorrect(question, chosen);
    await recordAttempt({
      id: uuid(),
      chapter_id: chapterId,
      question_id: question.id,
      chosen_index: chosen,
      correct,
      answered_at: new Date().toISOString(),
    });
    setChecked(correct);
    setResults((r) => [...r, correct]);
    if (correct) celebrate();
    else shakeCard();
    const verdict = correct
      ? 'Correct.'
      : `Not quite. The answer is: ${question.options[question.answer_index] ?? ''}.`;
    announce(verdict);
    if (audio && !textFeedback) {
      getSpeechEngine().speak(`${verdict} ${question.explanation}`, {
        rate,
        voiceURI,
        onEnd: () => undefined,
        onError: () => undefined,
      });
    }
  };

  const next = () => {
    setChecked(null);
    setChosen(null);
    setShowHint(false);
    setRevealed(revealOptions ? 1 : Number.POSITIVE_INFINITY);
    if (index + 1 < questions.length) {
      const nextIndex = index + 1;
      setIndex(nextIndex);
      if (checkpoints && nextIndex % 3 === 0) {
        setCheckpointPaused(true);
      }
    }
  };

  if (checkpointPaused) {
    return (
      <section aria-labelledby={`${id}-cp`} className="quiz checkpoint">
        <h2 id={`${id}-cp`}>Checkpoint: {index} questions done</h2>
        <p>There is no timer. Take a short pause, or continue when ready.</p>
        <button
          type="button"
          className="button"
          onClick={() => {
            setCheckpointPaused(false);
          }}
        >
          Continue quiz
        </button>
      </section>
    );
  }

  const citation = questionCitation(question, chunks);
  const last = index + 1 === questions.length;

  const visibleOptions = question.options.slice(0, revealed);
  const allShown = visibleOptions.length >= question.options.length;

  return (
    <section
      aria-labelledby={`${id}-q`}
      className={large ? 'quiz quiz--large' : 'quiz'}
      ref={cardScope}
    >
      <p className="quiz__progress">
        Question {index + 1} of {questions.length} · {question.topic}
        {audio && ' · Audio quiz: press 1 to 4 to choose'}
        {noTimer && ' · No timer — work at your own pace'}
        {(question.origin === 'generated-ulr' || question.origin === 'generated-local') && (
          <>
            {' '}
            <span className="badge badge--local">Generated from chapter</span>
          </>
        )}
      </p>
      <div className="quiz__bar" aria-hidden="true">
        <span style={{ width: `${(index / questions.length) * 100}%` }} />
      </div>
      <h2 id={`${id}-q`} tabIndex={-1} ref={heading}>
        {chunkTerms
          ? chunkLine(question.prompt, 5).map((part) => (
              <span key={part} className="quiz__chunk">
                <KeyTerms text={part} terms={chunkTerms} />{' '}
              </span>
            ))
          : question.prompt}
      </h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (checked === null) void check();
          else next();
        }}
      >
        <fieldset className="field" aria-describedby={error ? `${id}-error` : undefined}>
          <legend className="visually-hidden">{question.prompt}</legend>
          <div className="quiz__options">
            {visibleOptions.map((option, i) => {
              const state =
                checked === null
                  ? ''
                  : i === question.answer_index
                    ? ' quiz__option--right'
                    : i === chosen
                      ? ' quiz__option--wrong'
                      : '';
              return (
                <M3Radio
                  key={option}
                  inputRef={i === 0 ? firstOption : undefined}
                  name={`${id}-option`}
                  value={i}
                  className={`quiz__option${state}`}
                  checked={chosen === i}
                  disabled={checked !== null}
                  label={chunkTerms ? <KeyTerms text={option} terms={chunkTerms} /> : option}
                  onChange={() => {
                    setChosen(i);
                    setError(null);
                  }}
                />
              );
            })}
          </div>
          {!allShown && checked === null && (
            <M3Button
              variant="tonal"
              compact
              className="quiz__reveal"
              onClick={() => {
                setRevealed((n) => n + 1);
              }}
            >
              Show the next option ({visibleOptions.length} of {question.options.length} shown)
            </M3Button>
          )}
          {error && (
            <p className="field__error" id={`${id}-error`}>
              {error}
            </p>
          )}
        </fieldset>
        {checked !== null && (
          <motion.div
            ref={feedback}
            tabIndex={-1}
            className={`${checked ? 'status status--success' : 'status status--error'}${textFeedback ? ' quiz__feedback--text' : ''}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: DURATION.md / 1000, delay: checked ? 0 : 0.2 }}
          >
            <p className="status__title">
              {checked && (
                <svg
                  viewBox="0 0 24 24"
                  width="22"
                  height="22"
                  aria-hidden="true"
                  className="quiz__tick"
                >
                  <motion.path
                    d="M5 12.5l4.5 4.5L19 7.5"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ duration: DURATION.md / 1000 }}
                  />
                </svg>
              )}
              {checked
                ? 'Correct.'
                : `Not quite. The answer is: ${question.options[question.answer_index] ?? ''}.`}
            </p>
            <p>
              {textFeedback && <strong>Why: </strong>}
              {question.explanation} {citation && <CitationChip citation={citation} />}
            </p>
          </motion.div>
        )}
        <div className="button-row quiz__actions">
          <button type="submit" className="button" ref={buttonScope}>
            {checked === null ? 'Check answer' : last ? 'See results' : 'Next question'}
          </button>
          {checked === null && (
            <button
              type="button"
              className="button button--secondary button--compact"
              aria-expanded={showHint}
              onClick={() => {
                setShowHint(!showHint);
              }}
            >
              {showHint ? 'Hide hint' : 'Show hint'}
            </button>
          )}
        </div>
        {showHint && checked === null && (
          <p className="field__hint" role="status">
            Hint: {question.hint || `Check ${question.topic} on page ${question.page}.`}
          </p>
        )}
      </form>
    </section>
  );
}
