import { useEffect, useState } from 'react';
import type { TutorResult } from '@saha/shared';
import { getSpeechEngine } from '../../lib/speech/useReadAloud';
import { markSpoken, sentenceOffsets } from '../../lib/tutor/highlight';
import { useSettings } from '../../stores/settings';
import { CitationChip } from './CitationChip';

type Answer = Extract<TutorResult, { kind: 'answer' }>;

function ReadAloudButton({
  text,
  onWord,
}: {
  text: string;
  onWord: (range: [number, number] | null) => void;
}) {
  const engine = getSpeechEngine();
  const rate = useSettings((s) => s.speechRate);
  const voiceURI = useSettings((s) => s.voiceURI);
  const [speaking, setSpeaking] = useState(false);

  useEffect(
    () => () => {
      if (speaking) engine.cancel();
    },
    [engine, speaking],
  );

  if (!engine.supported) return null;
  return (
    <button
      type="button"
      className="button button--secondary button--compact"
      aria-pressed={speaking}
      onClick={() => {
        if (speaking) {
          engine.cancel();
          setSpeaking(false);
          onWord(null);
          return;
        }
        setSpeaking(true);
        const finish = () => {
          setSpeaking(false);
          onWord(null);
        };
        engine.speak(text, {
          rate,
          voiceURI,
          onWord: (start, end) => {
            onWord([start, end]);
          },
          onEnd: finish,
          onError: finish,
        });
      }}
    >
      {speaking ? 'Stop reading' : 'Read aloud'}
    </button>
  );
}

/** A finished answer: sentences with citation chips, and read-aloud with word highlighting. */
export function AnswerBody({ answer }: { answer: Answer }) {
  const readAloud = useSettings((s) => s.readAloud);
  const [spoken, setSpoken] = useState<[number, number] | null>(null);
  const texts = answer.sentences.map((s) => s.text);
  const offsets = sentenceOffsets(texts);

  const sentence = (index: number) => {
    const s = answer.sentences[index];
    if (!s) return null;
    return (
      <>
        {markSpoken(s.text, offsets[index] ?? 0, spoken).map((piece) =>
          piece.marked ? (
            <mark key={piece.start} className="spoken">
              {piece.text}
            </mark>
          ) : (
            <span key={piece.start}>{piece.text}</span>
          ),
        )}
        {s.citation && (
          <>
            {' '}
            <CitationChip citation={s.citation} />
          </>
        )}
      </>
    );
  };

  return (
    <>
      {answer.format === 'steps' ? (
        <ol className="answer answer--steps">
          {answer.sentences.map((s, i) => (
            <li key={s.text}>{sentence(i)}</li>
          ))}
        </ol>
      ) : (
        <p className="answer">
          {answer.sentences.map((s, i) => (
            <span key={s.text}>
              {i > 0 && ' '}
              {sentence(i)}
            </span>
          ))}
        </p>
      )}
      {readAloud && <ReadAloudButton text={texts.join(' ')} onWord={setSpoken} />}
    </>
  );
}
