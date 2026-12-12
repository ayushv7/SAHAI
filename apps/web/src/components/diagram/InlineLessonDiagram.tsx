import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Volume2, Square } from 'lucide-react';
import type { Diagram } from '@saha/shared';
import { getSpeechEngine, subscribeSpeechChange } from '../../lib/speech/useReadAloud';
import { useSettings } from '../../stores/settings';
import { AdaptiveIcon } from '../../theme/M3Icons';

function formatNarration(diagram: Diagram): string {
  const parts: string[] = [diagram.visible_title || diagram.title];
  const overview = diagram.explanation?.purpose || diagram.summary;
  if (overview) parts.push(overview);
  if (diagram.explanation?.how_it_works) parts.push(diagram.explanation.how_it_works);
  if (diagram.nodes.length > 0) {
    parts.push(`Key parts: ${diagram.nodes.map((n) => n.label).join(', ')}.`);
  }
  const verifiedEdges = diagram.edges.filter((e) => e.verification_status !== 'uncertain');
  if (verifiedEdges.length > 0) {
    const byId = new Map(diagram.nodes.map((n) => [n.id, n.label]));
    parts.push(
      `Connections: ${verifiedEdges
        .slice(0, 4)
        .map((e) => `${byId.get(e.source) ?? e.source} to ${byId.get(e.target) ?? e.target}`)
        .join('; ')}.`,
    );
  }
  return parts.join(' ');
}

/**
 * Calm, uncluttered inline diagram explanation woven directly between analyzed lesson text and
 * transcribed passages so learners read about the figure right in context.
 */
export function InlineLessonDiagram({
  diagram,
  chapterId,
}: {
  diagram: Diagram;
  chapterId?: number;
}) {
  const speechRate = useSettings((s) => s.speechRate);
  const voiceURI = useSettings((s) => s.voiceURI);

  const [imgBroken, setImgBroken] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const selfSpeakGuard = useRef(false);

  useEffect(() => {
    return subscribeSpeechChange(() => {
      if (selfSpeakGuard.current) {
        selfSpeakGuard.current = false;
        return;
      }
      setPlaying(false);
    });
  }, []);

  const nodesById = useMemo(
    () => new Map(diagram.nodes.map((n) => [n.id, n.label])),
    [diagram.nodes],
  );

  // Never render an empty card if the underlying extracted diagram image failed to load and there
  // are no structured parts to show instead.
  if (imgBroken && diagram.nodes.length === 0) {
    return null;
  }

  const title = diagram.visible_title || diagram.title;
  const overview = diagram.explanation?.purpose || diagram.summary;
  const howItWorks =
    diagram.explanation?.how_it_works && diagram.explanation.how_it_works !== overview
      ? diagram.explanation.how_it_works
      : null;

  const shownEdges = diagram.edges
    .filter((e) => e.verification_status !== 'uncertain' || diagram.edges.length <= 3)
    .slice(0, 4);
  const selectedNode = diagram.nodes.find((n) => n.id === selectedNodeId) ?? null;

  const toggleListen = () => {
    const engine = getSpeechEngine();
    if (!engine.supported) return;
    if (playing) {
      engine.cancel();
      setPlaying(false);
      return;
    }
    setPlaying(true);
    selfSpeakGuard.current = true;
    engine.speak(formatNarration(diagram), {
      rate: speechRate,
      voiceURI,
      onEnd: () => {
        setPlaying(false);
      },
      onError: () => {
        setPlaying(false);
      },
    });
  };

  return (
    <figure
      className="inline-diagram"
      data-inline-diagram={diagram.id}
      aria-label={`Diagram: ${title}`}
    >
      {diagram.crop_url && !imgBroken && (
        <div className="inline-diagram__media">
          <img
            src={diagram.crop_url}
            alt={`Diagram: ${title}`}
            className="inline-diagram__img"
            loading="lazy"
            onError={() => {
              setImgBroken(true);
            }}
          />
        </div>
      )}

      <div className="inline-diagram__content">
        <figcaption className="inline-diagram__title">
          <strong>{title}</strong>
          {diagram.page > 0 && (
            <span className="inline-diagram__meta">
              {' '}
              ·{' '}
              {diagram.source_type === 'docx' ? `Section ${diagram.page}` : `Page ${diagram.page}`}
            </span>
          )}
        </figcaption>

        {overview && <p className="inline-diagram__summary">{overview}</p>}
        {howItWorks && <p className="inline-diagram__how">{howItWorks}</p>}

        {diagram.nodes.length > 0 && (
          <div className="inline-diagram__parts" role="group" aria-label={`Parts of ${title}`}>
            {diagram.nodes.slice(0, 6).map((node) => {
              const active = selectedNodeId === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  className={`inline-diagram__part${active ? ' is-selected' : ''}`}
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedNodeId(active ? null : node.id);
                  }}
                >
                  {node.label}
                </button>
              );
            })}
          </div>
        )}

        {selectedNode && (
          <p className="inline-diagram__note" role="status">
            <strong>{selectedNode.label}:</strong> {selectedNode.detail}
          </p>
        )}

        {shownEdges.length > 0 && (
          <p className="inline-diagram__edges">
            <strong>Connections:</strong>{' '}
            {shownEdges
              .map((edge) => {
                const src = nodesById.get(edge.source) ?? edge.source;
                const dst = nodesById.get(edge.target) ?? edge.target;
                const tag = edge.verification_status === 'uncertain' ? ' (uncertain)' : '';
                return `${src} -> ${dst}${tag}`;
              })
              .join('; ')}
          </p>
        )}

        <div className="inline-diagram__actions">
          <button
            type="button"
            className="button button--secondary button--compact"
            onClick={toggleListen}
          >
            {playing ? (
              <>
                <AdaptiveIcon name="stop" Lucide={Square} size={14} /> Stop diagram audio
              </>
            ) : (
              <>
                <AdaptiveIcon name="volumeOn" Lucide={Volume2} size={14} /> Listen to diagram
              </>
            )}
          </button>
          {chapterId !== undefined &&
            (diagram.nodes.length > 0 ? (
              <Link className="link-button" to={`/learn/${chapterId}/diagram/${diagram.id}`}>
                Open interactive diagram<span className="visually-hidden"> for {title}</span>
              </Link>
            ) : (
              <Link className="link-button" to={`/learn/${chapterId}/pages#diagram-${diagram.id}`}>
                Open in page reader<span className="visually-hidden"> for {title}</span>
              </Link>
            ))}
        </div>
      </div>
    </figure>
  );
}
