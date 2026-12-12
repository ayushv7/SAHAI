import { useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { AnswerMode, AnswerOrigin, TutorToolAction } from '@saha/shared';
import { errorMessage } from '../../lib/api';
import { getSpeechEngine } from '../../lib/speech/useReadAloud';
import { useCitation } from '../../stores/citation';
import { useSettings } from '../../stores/settings';
import { AnswerBody } from './AnswerBody';
import { isActive, type Exchange } from './exchanges';
import { OriginBadge } from './OriginBadge';
import { RetrievalView } from './RetrievalView';

export const MODE_LABEL: Record<AnswerMode, string> = {
  standard: 'Standard',
  simpler: 'Simpler',
  example: 'Example',
  steps: 'Step by step',
};
const ALL_MODES: AnswerMode[] = ['standard', 'simpler', 'example', 'steps'];

export const NO_ANSWER = {
  'off-topic': 'I can’t verify that from this chapter. Nothing in it matches your question.',
  uncovered: 'I can’t verify that from this chapter. These are the nearest sources:',
} as const;

interface Props {
  chapterId?: number;
  exchange: Exchange;
  origin: AnswerOrigin;
  onStop: () => void;
  onMode: (mode: AnswerMode) => void;
}

function ModeButtons({ exchange, onMode }: Pick<Props, 'exchange' | 'onMode'>) {
  const id = useId();
  const busy = isActive(exchange);
  return (
    <div className="modes" role="group" aria-labelledby={`${id}-label`}>
      <span id={`${id}-label`} className="modes__label">
        Answer style
      </span>
      {ALL_MODES.map((mode) => {
        const available = exchange.modes.includes(mode);
        const disabled = busy || !available || exchange.mode === mode;
        return (
          <button
            key={mode}
            type="button"
            className="chip chip--mode"
            aria-pressed={exchange.mode === mode}
            aria-disabled={disabled}
            aria-label={
              available ? undefined : `${MODE_LABEL[mode]}, not available for this answer`
            }
            onClick={() => {
              if (!disabled) onMode(mode);
            }}
          >
            {MODE_LABEL[mode]}
          </button>
        );
      })}
    </div>
  );
}

export function ExchangeView({ chapterId, exchange, origin, onStop, onMode }: Props) {
  const answerRef = useRef<HTMLDivElement>(null);
  const [speaking, setSpeaking] = useState(false);
  const showCitation = useCitation((s) => s.show);
  const rate = useSettings((s) => s.speechRate);
  const voiceURI = useSettings((s) => s.voiceURI);
  const { question, status, retrieval, streamed, result } = exchange;
  const answered = result?.kind === 'answer' || status === 'streaming';
  const speech = getSpeechEngine();

  const toggleSpeak = () => {
    if (!result || result.kind !== 'answer' || !speech.supported) return;
    if (speaking) {
      speech.cancel();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    speech.speak(result.sentences.map((s) => s.text).join(' '), {
      rate,
      voiceURI,
      onEnd: () => {
        setSpeaking(false);
      },
      onError: () => {
        setSpeaking(false);
      },
    });
  };

  return (
    <li className="exchange">
      <p className="exchange__question">
        <span className="visually-hidden">You asked: </span>
        {question}
      </p>
      {retrieval && <RetrievalView trace={retrieval} answered={answered} />}
      <div ref={answerRef} tabIndex={-1} className="exchange__body">
        {status === 'searching' && <p className="status--loading">Searching the chapter…</p>}
        {(status === 'streaming' || status === 'stopped') && (
          <>
            <OriginBadge origin={exchange.origin ?? origin} />
            <p
              className={status === 'streaming' ? 'answer answer--streaming' : 'answer'}
              aria-busy={status === 'streaming'}
            >
              {streamed}
            </p>
            {status === 'stopped' && (
              <p className="field__hint">Stopped. Sources appear once an answer finishes.</p>
            )}
          </>
        )}
        {status === 'streaming' && (
          <button
            type="button"
            className="button button--secondary button--compact"
            onClick={() => {
              onStop();
              answerRef.current?.focus();
            }}
          >
            Stop
          </button>
        )}
        {status === 'failed' && (
          <p className="field__error">The tutor could not answer: {errorMessage(exchange.error)}</p>
        )}
        {status === 'done' && result?.kind === 'answer' && (
          <>
            <OriginBadge origin={result.origin} />
            {speech.supported && (
              <button
                type="button"
                className="chip chip--compact"
                aria-pressed={speaking}
                onClick={toggleSpeak}
              >
                {speaking ? 'Stop reading' : 'Read answer aloud'}
              </button>
            )}
            <AnswerBody answer={result} />
            {result.suggestedActions && result.suggestedActions.length > 0 && (
              <div className="modes" role="group" aria-label="Suggested lesson actions">
                {result.suggestedActions.map((action: TutorToolAction) => {
                  if (action.tool === 'generate_quiz' && chapterId) {
                    return (
                      <Link
                        key={action.tool}
                        className="chip chip--compact"
                        to={`/learn/${chapterId}/quiz`}
                      >
                        {action.label}
                      </Link>
                    );
                  }
                  if (action.tool === 'explore_diagram' && chapterId && action.diagram_id) {
                    return (
                      <Link
                        key={action.tool}
                        className="chip chip--compact"
                        to={`/learn/${chapterId}/diagram/${action.diagram_id}`}
                      >
                        {action.label}
                      </Link>
                    );
                  }
                  if (action.tool === 'open_lesson_section') {
                    const matchedSentence = result.sentences.find(
                      (s) =>
                        s.citation &&
                        ((action.chunk_id && s.citation.chunkId === action.chunk_id) ||
                          (action.page && s.citation.page === action.page)),
                    );
                    const matchedPassage = result.retrieval.used.find(
                      (p) =>
                        (action.chunk_id && p.chunkId === action.chunk_id) ||
                        (action.page && p.page === action.page),
                    );
                    const targetCitation =
                      matchedSentence?.citation ??
                      (matchedPassage
                        ? {
                            chunkId: matchedPassage.chunkId,
                            source: matchedPassage.source,
                            page: matchedPassage.page,
                            start: 0,
                            end: matchedPassage.text.length,
                          }
                        : null);
                    if (!targetCitation) return null;
                    return (
                      <button
                        key={action.tool}
                        type="button"
                        className="chip chip--compact"
                        onClick={(e) => {
                          showCitation(targetCitation, e.currentTarget);
                        }}
                      >
                        {action.label}
                      </button>
                    );
                  }
                  if (action.tool === 'simplify_explanation') {
                    return (
                      <button
                        key={action.tool}
                        type="button"
                        className="chip chip--compact"
                        onClick={() => {
                          onMode('simpler');
                        }}
                      >
                        {action.label}
                      </button>
                    );
                  }
                  if (action.tool === 'read_aloud' && speech.supported) {
                    return (
                      <button
                        key={action.tool}
                        type="button"
                        className="chip chip--compact"
                        onClick={toggleSpeak}
                      >
                        {action.label}
                      </button>
                    );
                  }
                  if (action.tool === 'search_lesson') {
                    return (
                      <button
                        key={action.tool}
                        type="button"
                        className="chip chip--compact"
                        onClick={() => {
                          document.getElementById('lesson')?.scrollIntoView({ block: 'start' });
                        }}
                      >
                        {action.label}
                      </button>
                    );
                  }
                  return null;
                })}
              </div>
            )}
          </>
        )}
        {status === 'done' && result?.kind === 'no-answer' && (
          <p className="answer">{NO_ANSWER[result.reason]}</p>
        )}
      </div>
      {exchange.modes.length > 0 && <ModeButtons exchange={exchange} onMode={onMode} />}
    </li>
  );
}
