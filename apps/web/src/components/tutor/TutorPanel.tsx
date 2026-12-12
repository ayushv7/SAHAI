import { useId, useMemo, useRef, useState, type SubmitEvent } from 'react';
import type { AnswerMode, ChapterDetail, TutorPack, TutorResult } from '@saha/shared';
import { CachedAnswersTutor } from '../../lib/tutor/cachedAnswers';
import { LocalModelTutor } from '../../lib/tutor/localModel';
import { useAnnouncer } from '../../stores/announcer';
import { useConnectivity } from '../../stores/network';
import { useSettings } from '../../stores/settings';
import { longLabel } from './citationLabel';
import { ExchangeView, NO_ANSWER } from './ExchangeView';
import { useTutorSession } from './useTutorSession';
import { VoiceQuestion } from './VoiceQuestion';
import { M3Button, M3TextField } from '../../design-system/material3/components';
import { reducedMotion } from '../../lib/motion';

/** Reading pace for typed-out pre-written answers (two words per step). */
const TYPING_DELAY_MS = 70;

function announcement(result: TutorResult): string {
  if (result.kind === 'no-answer') return NO_ANSWER[result.reason];
  const text = result.sentences.map((s) => s.text).join(' ');
  const cited = new Set(
    result.sentences.flatMap((s) => (s.citation ? [longLabel(s.citation)] : [])),
  );
  const sources = cited.size ? ` Sources: ${[...cited].join(', ')}.` : '';
  const prefix =
    result.origin === 'local-model'
      ? 'Answer from local model'
      : result.origin === 'cloud'
        ? 'Answer from online model'
        : 'Answer, pre-written and available offline';
  return `${prefix}: ${text}${sources}`;
}

function useTypingDelay(): number {
  const typeOut = useSettings((s) => s.typeOutAnswers);
  const reduce = reducedMotion();
  return typeOut && !reduce ? TYPING_DELAY_MS : 0;
}

interface TutorOptions {
  /** Answer style new questions start in (ALO: "Simpler" for the Reading pathway). */
  defaultMode: AnswerMode;
  /** Offer "Ask by voice" (ALO: Non-visual pathway, online only). */
  voice: boolean;
  /** Active diagram ID for context-aware explanations. */
  diagramId?: string;
}

function Tutor({
  chapter,
  pack,
  defaultMode,
  voice,
  diagramId,
}: { chapter: ChapterDetail; pack: TutorPack } & TutorOptions) {
  const id = useId();
  const announce = useAnnouncer((s) => s.announce);
  const { server } = useConnectivity();
  const input = useRef<HTMLInputElement>(null);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const chunkKey = chapter.chunks.map((c) => c.id).join(',');
  const useLocalModel = !pack.provider.simulated && server;
  const tutor = useMemo(
    () =>
      useLocalModel
        ? new LocalModelTutor(chapter.id, chapter.chunks, pack.answers, pack.provider)
        : new CachedAnswersTutor(chapter.chunks, pack.answers, pack.provider),
    // The chapter is re-fetched while open; rebuild the index only when its chunks change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chapter.id, chunkKey, pack, useLocalModel],
  );
  const session = useTutorSession(tutor, {
    typingDelayMs: useTypingDelay(),
    onDone: (result) => {
      announce(announcement(result));
    },
    onStopped: () => {
      announce('Stopped.');
    },
  });

  const ask = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) {
      setError('Type a question first.');
      input.current?.focus();
      return;
    }
    const prev = session.exchanges.find((e) => e.result?.kind === 'answer');
    const followUpContext =
      prev && prev.result?.kind === 'answer'
        ? `Previous question: ${prev.question} | Answer: ${prev.result.sentences
            .map((s) => s.text)
            .join(' ')}`.slice(0, 400)
        : undefined;
    setError(null);
    setQuestion('');
    session.ask(trimmed, defaultMode, {
      ...(diagramId ? { diagramId } : {}),
      ...(followUpContext ? { followUpContext } : {}),
    });
  };

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    ask(question);
  };

  const examples = pack.answers.slice(0, 4).map((a) => a.question);

  return (
    <>
      {voice && (
        <VoiceQuestion
          onText={(text) => {
            ask(text);
          }}
        />
      )}
      <form className="form tutor__form" onSubmit={onSubmit} noValidate>
        <M3TextField
          id={`${id}-q`}
          inputRef={input}
          data-tutor-input
          label="Your question"
          type="text"
          autoComplete="off"
          value={question}
          errorText={error}
          onChange={(e) => {
            setQuestion(e.target.value);
          }}
        />
        <div>
          <M3Button variant="filled" type="submit">
            Ask
          </M3Button>
        </div>
      </form>
      {examples.length > 0 ? (
        <div className="tutor__examples">
          <p id={`${id}-examples`}>
            {pack.provider.simulated
              ? 'Questions this demo has answers for:'
              : 'Suggested questions:'}
          </p>
          <ul aria-labelledby={`${id}-examples`}>
            {examples.map((example) => (
              <li key={example}>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    ask(example);
                  }}
                >
                  {example}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="field__hint">
          {pack.provider.simulated
            ? 'There are no pre-written answers for this chapter, so the tutor can only point you to related passages.'
            : server
              ? 'Ask any question about this chapter. Every answer is checked against the textbook passages.'
              : 'There are no pre-written offline answers saved for this chapter, so offline questions can only point to related passages. Reconnect to the school server to ask the local model.'}
        </p>
      )}
      {session.exchanges.length > 0 && (
        <ol className="exchanges" aria-label="Questions and answers, newest first">
          {session.exchanges.map((e) => (
            <ExchangeView
              key={e.id}
              chapterId={chapter.id}
              exchange={e}
              origin={tutor.origin}
              onStop={() => {
                session.stop(e.id);
              }}
              onMode={(mode) => {
                session.changeMode(e.id, e.question, mode);
              }}
            />
          ))}
        </ol>
      )}
    </>
  );
}

/** Ask questions about the chapter; answers are grounded in its text and cite their sources. */
export function TutorPanel({
  chapter,
  pack,
  defaultMode = 'standard',
  voice = false,
  diagramId,
}: { chapter: ChapterDetail; pack: TutorPack } & Partial<TutorOptions>) {
  const id = useId();
  const { server } = useConnectivity();
  return (
    <section className="section tutor" id="tutor" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Ask about this chapter</h2>
      {pack.provider.simulated ? (
        <p className="tutor__label">
          <span className="badge badge--simulated">Simulated</span> Answers are pre-written for this
          sample chapter and matched to your question. Retrieval and sources are real: SAHA searches
          the chapter text and points to the exact sentence.
        </p>
      ) : server ? (
        <p className="tutor__label">
          <span className="badge badge--origin badge--local-model">Local model</span> Answers are
          generated on the school server using only this chapter’s text and verified against its
          passages.
        </p>
      ) : (
        <p className="tutor__label">
          <span className="badge badge--origin badge--cached">Offline</span> Using the copy saved on
          this device. Local model generation needs the school server.
        </p>
      )}
      <Tutor
        chapter={chapter}
        pack={pack}
        defaultMode={defaultMode}
        voice={voice}
        {...(diagramId ? { diagramId } : {})}
      />
    </section>
  );
}
