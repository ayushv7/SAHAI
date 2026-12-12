import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { AnswerMode, Chunk, Diagram } from '@saha/shared';
import { api } from '../../lib/api';
import { getSpeechEngine, useReadAloud } from '../../lib/speech/useReadAloud';
import { sentenceSpans } from '../../lib/tutor/sentences';
import { reducedMotion } from '../../lib/motion';
import { useConnectivity } from '../../stores/network';
import { useSettings } from '../../stores/settings';
import { InlineLessonDiagram } from '../diagram/InlineLessonDiagram';
import { workingDiagrams } from '../diagram/diagramQuality';
import { KeyTerms } from '../KeyTerms';
import { chapterSections } from './chapterSections';

export interface Idea {
  key: string;
  section: string;
  page: number | null;
  text: string;
}

/** The chapter as a list of single ideas (sentences), keeping their sections. */
export function ideasOf(chunks: Chunk[]): Idea[] {
  return chapterSections(chunks).flatMap((section) =>
    section.chunks.flatMap((chunk) =>
      sentenceSpans(chunk.text).map((s) => ({
        key: `${chunk.id}-${s.start}`,
        section: section.label,
        page: chunk.page ?? null,
        text: s.text,
      })),
    ),
  );
}

/** Reading pathway: one idea per line with reading ruler, spacing, pronunciation and explanations. */
export function ConceptFlow({
  chunks,
  terms,
  chapterId,
  diagrams = [],
}: {
  chunks: Chunk[];
  terms: readonly string[] | null;
  chapterId?: number;
  diagrams?: readonly Diagram[];
}) {
  const id = useId();
  const ideas = useMemo(() => ideasOf(chunks), [chunks]);
  const texts = useMemo(() => ideas.map((i) => i.text), [ideas]);
  const { state, supported, dispatch } = useReadAloud(texts);
  const current = state.index ?? 0;
  const currentIdea = ideas[current];

  const [ruler, setRuler] = useState(false);
  const [aidText, setAidText] = useState<string | null>(null);
  const [aidLabel, setAidLabel] = useState<string | null>(null);
  const [loadingAid, setLoadingAid] = useState(false);
  const [checkpointOpen, setCheckpointOpen] = useState(false);

  const spacing = useSettings((s) => s.spacing);
  const rate = useSettings((s) => s.speechRate);
  const voiceURI = useSettings((s) => s.voiceURI);
  const updateSettings = useSettings((s) => s.update);
  const { server } = useConnectivity();

  useEffect(() => {
    if (state.index === null) return;
    document
      .getElementById(`${id}-idea-${state.index}`)
      ?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [id, state.index]);

  const activeTerms = useMemo(() => {
    if (!terms || !currentIdea) return [];
    const lower = currentIdea.text.toLowerCase();
    return terms.filter((t) => lower.includes(t.toLowerCase()));
  }, [terms, currentIdea]);

  const pronounce = (phrase: string) => {
    const engine = getSpeechEngine();
    if (!engine.supported) return;
    engine.speak(phrase, {
      rate: Math.max(0.75, rate * 0.85),
      voiceURI,
      onEnd: () => undefined,
      onError: () => undefined,
    });
  };

  const requestExplanation = async (mode: Extract<AnswerMode, 'simpler' | 'example' | 'steps'>) => {
    if (!currentIdea) return;
    const modeLabel =
      mode === 'simpler' ? 'Simpler explanation' : mode === 'example' ? 'Example' : 'Step by step';
    setAidLabel(modeLabel);
    if (chapterId && server) {
      setLoadingAid(true);
      try {
        const res = await api.askTutor(chapterId, {
          question: `Explain: ${currentIdea.text}`,
          mode,
        });
        const answered = res.sentences
          .map((s) => s.text)
          .join(' ')
          .trim();
        if (answered) {
          setAidText(answered);
          return;
        }
      } catch {
        // Fall back cleanly to local idea guidance below.
      } finally {
        setLoadingAid(false);
      }
    }
    setAidText(
      mode === 'steps'
        ? `Break this idea down: ${currentIdea.text
            .split(/[,;:]/)
            .map((p) => p.trim())
            .filter(Boolean)
            .join(' -> ')}`
        : currentIdea.text,
    );
  };

  return (
    <section
      className={ruler ? 'section concept-flow concept-flow--ruler' : 'section concept-flow'}
      aria-labelledby={`${id}-title`}
    >
      <h2 id={`${id}-title`}>ConceptFlow</h2>
      <p className="field__hint">One idea at a time. The idea being read is highlighted.</p>
      <div className="player" role="group" aria-label="ConceptFlow controls">
        <button
          type="button"
          className="button button--secondary button--compact"
          aria-disabled={current === 0}
          onClick={() => {
            if (current > 0) dispatch({ type: 'previous' });
          }}
        >
          Previous idea
        </button>
        {supported && (
          <button
            type="button"
            className="button button--compact"
            onClick={() => {
              dispatch(
                state.status === 'playing'
                  ? { type: 'pause' }
                  : state.status === 'paused'
                    ? { type: 'resume' }
                    : { type: 'play' },
              );
            }}
          >
            {state.status === 'playing'
              ? 'Pause'
              : state.status === 'paused'
                ? 'Resume'
                : 'Read along'}
          </button>
        )}
        <button
          type="button"
          className="button button--secondary button--compact"
          aria-disabled={current >= ideas.length - 1}
          onClick={() => {
            if (current < ideas.length - 1) dispatch({ type: 'next' });
          }}
        >
          Next idea
        </button>
        <p className="player__status">
          Idea {current + 1} of {ideas.length}
        </p>
      </div>
      <div className="concept-flow__tools" role="group" aria-label="Reading aids">
        <button
          type="button"
          className="chip chip--mode"
          aria-pressed={ruler}
          onClick={() => {
            setRuler(!ruler);
          }}
        >
          Reading ruler
        </button>
        <button
          type="button"
          className="chip chip--mode"
          aria-pressed={spacing === 'wide'}
          onClick={() => {
            updateSettings({ spacing: spacing === 'wide' ? 'standard' : 'wide' });
          }}
        >
          Wide spacing
        </button>
        {supported && currentIdea && (
          <button
            type="button"
            className="chip chip--mode"
            onClick={() => {
              pronounce(currentIdea.text);
            }}
          >
            Pronounce slowly
          </button>
        )}
        {currentIdea && (
          <>
            <button
              type="button"
              className="chip chip--mode"
              onClick={() => {
                void requestExplanation('simpler');
              }}
            >
              Explain simply
            </button>
            <button
              type="button"
              className="chip chip--mode"
              onClick={() => {
                void requestExplanation('example');
              }}
            >
              Example
            </button>
            <button
              type="button"
              className="chip chip--mode"
              onClick={() => {
                void requestExplanation('steps');
              }}
            >
              Step by step
            </button>
          </>
        )}
        <button
          type="button"
          className="chip chip--mode"
          aria-pressed={checkpointOpen}
          onClick={() => {
            setCheckpointOpen(!checkpointOpen);
          }}
        >
          Checkpoint
        </button>
      </div>
      {activeTerms.length > 0 && (
        <div className="concept-flow__aid" role="region" aria-label="Vocabulary in this idea">
          <p className="field__hint">
            Vocabulary ({activeTerms.length}):{' '}
            {activeTerms.map((term) => (
              <button
                key={term}
                type="button"
                className="chip chip--compact"
                onClick={() => {
                  pronounce(term);
                  setAidLabel(`Vocabulary: ${term}`);
                  setAidText(`Appears in this lesson idea: “${currentIdea?.text ?? ''}”`);
                }}
              >
                {term}
              </button>
            ))}
          </p>
        </div>
      )}
      {(loadingAid || aidText) && (
        <div className="concept-flow__aid" role="status">
          <p className="eyebrow">{aidLabel}</p>
          <p>{loadingAid ? 'Looking up chapter support…' : aidText}</p>
        </div>
      )}
      {checkpointOpen && (
        <div className="concept-flow__aid" role="region" aria-label="Comprehension checkpoint">
          <p>
            Pause on <strong>{currentIdea?.section ?? 'this section'}</strong>: can you restate this
            idea in your own words?
          </p>
          {chapterId && (
            <p>
              <Link to={`/learn/${chapterId}/quiz`}>Try chapter practice questions</Link>
            </p>
          )}
        </div>
      )}
      <ol className="ideas">
        {ideas.map((idea, i) => {
          const isSectionEnd = i === ideas.length - 1 || ideas[i + 1]?.section !== idea.section;
          const cleanList = workingDiagrams(diagrams);
          const sectionDiagrams = isSectionEnd
            ? cleanList.filter(
                (d) => d.page === idea.page || (idea.page === null && i === ideas.length - 1),
              )
            : [];
          return (
            <li
              key={idea.key}
              id={`${id}-idea-${i}`}
              className="idea"
              aria-current={i === current ? 'step' : undefined}
            >
              {(i === 0 || ideas[i - 1]?.section !== idea.section) && (
                <span className="idea__section">{idea.section}</span>
              )}
              <KeyTerms text={idea.text} terms={terms} />
              {sectionDiagrams.map((d) => (
                <InlineLessonDiagram
                  key={d.id}
                  diagram={d}
                  {...(chapterId !== undefined ? { chapterId } : {})}
                />
              ))}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
