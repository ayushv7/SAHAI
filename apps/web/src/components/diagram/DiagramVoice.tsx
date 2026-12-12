import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { motion } from 'motion/react';
import { DURATION, EASE_OUT } from '../../lib/motion';
import type { Chunk, Diagram } from '@saha/shared';
import {
  connectionStatus,
  deadEndMessage,
  describeNode,
  diagramOverview,
  UNVERIFIED_WARNING,
  move,
  nodeById,
  nodeVerificationInfo,
  positionWords,
  type Direction,
  type Point,
} from '../../lib/diagram/navigation';
import { DiagramSound, earconFor } from '../../lib/diagram/sound';
import { getSpeechEngine } from '../../lib/speech/useReadAloud';
import { citeSentence } from '../../lib/tutor/sentences';
import { useSettings } from '../../stores/settings';
import { CitationChip } from '../tutor/CitationChip';
import { CircuitSymbol, labelAnchor } from './CircuitSymbols';
import { useFocusRing } from './useFocusRing';

const KEYS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

const KIND_WORD: Record<Diagram['nodes'][number]['kind'], string> = {
  battery: 'Battery',
  cell: 'Cell',
  switch: 'Switch',
  bulb: 'Bulb',
  resistor: 'Resistor',
  ammeter: 'Ammeter',
  voltmeter: 'Voltmeter',
  wire: 'Wire',
  junction: 'Junction',
  lens: 'Lens',
  mirror: 'Mirror',
  ray: 'Ray',
  axis: 'Axis',
  point: 'Point',
  process: 'Process step',
  decision: 'Decision',
  start_end: 'Start / End',
  block: 'Block',
  node: 'Node',
  arrow: 'Flow arrow',
  organ: 'Organ / part',
  structure: 'Structure',
  legend: 'Legend',
  label: 'Label',
  unknown: 'Uncertain part',
  other: 'Component',
};

function wirePath(points: Point[]): string {
  return points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ');
}

/** Full drawing area: x −4…130, y −4…104 (labels sit to the right of the circuit). */
const VIEW = { x: -4, y: -4, w: 134, h: 108 };
const ZOOMS = [1, 2, 3] as const;

/** The visible area when zoomed to `zoom` around (cx, cy), kept inside the drawing. */
export function zoomBox(cx: number, cy: number, zoom: number) {
  const w = VIEW.w / zoom;
  const h = VIEW.h / zoom;
  const x = Math.min(Math.max(cx - w / 2, VIEW.x), VIEW.x + VIEW.w - w);
  const y = Math.min(Math.max(cy - h / 2, VIEW.y), VIEW.y + VIEW.h - h);
  return { x, y, w, h };
}

interface DiagramVoiceProps {
  /** VisionAdapt: zoom around the current part, with an overview that keeps context. */
  zoomable?: boolean;
  diagram: Diagram;
  chunks: Chunk[];
  /** Escape moves focus here, out of the diagram. */
  onExit: () => void;
}

/** Explore a circuit by keyboard: arrows follow wires, each part is spoken and sounded in space. */
export function DiagramVoice({ zoomable = false, diagram, chunks, onExit }: DiagramVoiceProps) {
  const id = useId();
  const readAloud = useSettings((s) => s.readAloud);
  const rate = useSettings((s) => s.speechRate);
  const voiceURI = useSettings((s) => s.voiceURI);
  const siteContrast = useSettings((s) => s.contrast);
  const start = diagram.nodes[0];
  const [currentId, setCurrentId] = useState(start?.id ?? '');
  const [path, setPath] = useState<Point[]>(start ? [[start.x, start.y]] : []);
  const [message, setMessage] = useState('');
  const [showDetail, setShowDetail] = useState(false);
  const [speak, setSpeak] = useState(readAloud);
  const [highContrast, setHighContrast] = useState(siteContrast === 'high');
  const [largeLabels, setLargeLabels] = useState(zoomable);
  const [sound, setSound] = useState<DiagramSound | null>(null);
  const [zoom, setZoom] = useState<(typeof ZOOMS)[number]>(zoomable ? 2 : 1);
  const soundRef = useRef(sound);
  const ring = useFocusRing(path);
  const current = nodeById(diagram, currentId);

  useEffect(() => {
    soundRef.current = sound;
  });
  useEffect(
    () => () => {
      soundRef.current?.close();
    },
    [],
  );

  const say = (text: string) => {
    setMessage(text);
    if (speak) {
      getSpeechEngine().speak(text, {
        rate,
        voiceURI,
        onEnd: () => undefined,
        onError: () => undefined,
      });
    }
  };

  const citation = useMemo(() => {
    if (!current) return null;
    const onPage = chunks.filter((c) => c.source === 'pdf' && c.page === current.page);
    return citeSentence(current.detail, onPage);
  }, [current, chunks]);

  const connections = useMemo(() => connectionStatus(diagram, currentId), [diagram, currentId]);

  if (!current) return null;

  const go = (nextId: string, points: Point[]) => {
    const node = nodeById(diagram, nextId);
    if (!node) return;
    setCurrentId(nextId);
    setPath(points);
    setShowDetail(false);
    sound?.play(earconFor(node), node);
    say(describeNode(diagram, nextId));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const direction = KEYS[event.key];
    if (direction) {
      event.preventDefault();
      const next = move(diagram, currentId, direction);
      if (next) go(next.node.id, next.points);
      else {
        sound?.play('dead-end', current);
        say(deadEndMessage(direction));
      }
      return;
    }
    if (event.key === 'Home' && start) {
      event.preventDefault();
      go(start.id, [[start.x, start.y]]);
    } else if (event.key === 'o' || event.key === 'O') {
      event.preventDefault();
      say(diagramOverview(diagram));
    } else if (event.key === 'v' || event.key === 'V') {
      event.preventDefault();
      say(nodeVerificationInfo(diagram, current));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setShowDetail(true);
      const warning = current.verified ? '' : ` ${UNVERIFIED_WARNING}`;
      say(`${current.label}. ${current.detail} From page ${current.page}.${warning}`);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onExit();
    }
  };

  const toggleSound = () => {
    if (sound) {
      sound.close();
      setSound(null);
    } else {
      setSound(DiagramSound.create());
    }
  };

  return (
    <div
      className={`diagram${highContrast ? ' diagram--hc' : ''}${largeLabels ? ' diagram--large-labels' : ''}`}
    >
      <div className="diagram__toolbar" role="group" aria-label="Diagram options">
        <button
          type="button"
          className="chip chip--mode"
          onClick={() => {
            say(diagramOverview(diagram));
          }}
        >
          Overview (O)
        </button>
        <button
          type="button"
          className="chip chip--mode"
          onClick={() => {
            say(nodeVerificationInfo(diagram, current));
          }}
        >
          Verify info (V)
        </button>
        <button
          type="button"
          className="chip chip--mode"
          aria-pressed={sound !== null}
          onClick={toggleSound}
        >
          Sound
        </button>
        <button
          type="button"
          className="chip chip--mode"
          aria-pressed={speak}
          onClick={() => {
            setSpeak(!speak);
            if (speak) getSpeechEngine().cancel();
          }}
        >
          Speak
        </button>
        <button
          type="button"
          className="chip chip--mode"
          aria-pressed={highContrast}
          onClick={() => {
            setHighContrast(!highContrast);
          }}
        >
          High-contrast diagram
        </button>
        <button
          type="button"
          className="chip chip--mode"
          aria-pressed={largeLabels}
          onClick={() => {
            setLargeLabels(!largeLabels);
          }}
        >
          Large labels
        </button>
        {zoomable &&
          ZOOMS.map((z) => (
            <button
              key={z}
              type="button"
              className="chip chip--mode"
              aria-pressed={zoom === z}
              aria-label={`Zoom ${z} times`}
              onClick={() => {
                setZoom(z);
              }}
            >
              {z}×
            </button>
          ))}
      </div>

      {/* role="application" is deliberate: screen readers then pass arrow keys to the explorer
          instead of using them to read the page. Everything it says goes to the live region. */}
      {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      <div
        className="diagram__canvas"
        role="application"
        tabIndex={0}
        aria-roledescription="circuit explorer"
        aria-label={diagram.title}
        aria-describedby={`${id}-help ${id}-now`}
        onKeyDown={onKeyDown}
        onFocus={() => {
          if (!message) say(`${diagram.summary} ${describeNode(diagram, currentId)}`);
        }}
      >
        {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
        <svg
          viewBox={(() => {
            const b = zoomBox(ring[0], ring[1], zoom);
            return `${b.x} ${b.y} ${b.w} ${b.h}`;
          })()}
          aria-hidden="true"
          focusable="false"
        >
          {diagram.edges.map((edge) => {
            const from = nodeById(diagram, edge.source);
            const to = nodeById(diagram, edge.target);
            if (!from || !to) return null;
            return (
              <motion.path
                key={edge.id}
                className={edge.verified === false ? 'wire wire--unverified' : 'wire'}
                d={wirePath([[from.x, from.y], ...edge.via, [to.x, to.y]])}
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: DURATION.lg / 1000, ease: EASE_OUT }}
              />
            );
          })}
          {path.length > 1 && <path className="wire wire--trail" d={wirePath(path)} />}
          {diagram.nodes.map((node) => {
            const label = labelAnchor(node);
            return (
              <g
                key={node.id}
                data-narration={describeNode(diagram, node.id)}
                className={`part${node.id === currentId ? ' part--current' : ''}${node.verified ? '' : ' part--unverified'}`}
              >
                <CircuitSymbol node={node} />
                {node.label_short && (
                  <text x={label.x} y={label.y} textAnchor={label.anchor} className="part__label">
                    {node.verified ? node.label_short : `${node.label_short} ?`}
                  </text>
                )}
              </g>
            );
          })}
          <circle className="focus-ring" cx={ring[0]} cy={ring[1]} r={9} />
        </svg>
      </div>
      {zoom > 1 && (
        <svg
          className="diagram__overview"
          viewBox="-4 -4 134 108"
          aria-hidden="true"
          focusable="false"
        >
          {diagram.edges.map((edge) => {
            const from = nodeById(diagram, edge.source);
            const to = nodeById(diagram, edge.target);
            if (!from || !to) return null;
            return (
              <path
                key={edge.id}
                className="wire"
                d={wirePath([[from.x, from.y], ...edge.via, [to.x, to.y]])}
              />
            );
          })}
          {(() => {
            const b = zoomBox(ring[0], ring[1], zoom);
            return <rect className="diagram__viewport" x={b.x} y={b.y} width={b.w} height={b.h} />;
          })()}
        </svg>
      )}
      <p id={`${id}-help`} className="field__hint">
        Arrow keys follow wires. Home returns to the start. Enter tells you more. O gives overview,
        V checks verification, Escape leaves the diagram.
      </p>

      <div className="diagram__now" id={`${id}-now`}>
        <p className="diagram__kind">
          {KIND_WORD[current.kind]} · {positionWords(current)}
        </p>
        <p className="diagram__label">{current.label}</p>
        {!current.verified && (
          <p className="diagram__warning">
            {UNVERIFIED_WARNING} Label not checked by a teacher against page {current.page}.
          </p>
        )}
        <p>
          Verified connections:{' '}
          {connections.verified.length > 0
            ? connections.verified
                .map((n) =>
                  n.edge.connection_type
                    ? `${n.node.label} (${n.edge.connection_type})`
                    : n.node.label,
                )
                .join(', ')
            : 'None confirmed yet'}
        </p>
        {connections.pending.length > 0 && (
          <p className="diagram__warning">
            Pending connections: {connections.pending.map((n) => n.node.label).join(', ')} —
            unverified, so SAHA will not claim this link.
          </p>
        )}
        {showDetail && (
          <p>
            {current.detail} {citation && <CitationChip citation={citation} />}
          </p>
        )}
      </div>
      {/* Spoken text for screen readers; the application role passes arrow keys through. */}
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {message}
      </div>

      <details className="diagram__parts">
        <summary>Parts list (text version of the diagram)</summary>
        <table>
          <caption className="visually-hidden">Parts and their connections</caption>
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col">Position</th>
              <th scope="col">Connects to</th>
              <th scope="col">Label checked</th>
            </tr>
          </thead>
          <tbody>
            {diagram.nodes.map((node) => (
              <tr key={node.id}>
                <th scope="row">{node.label}</th>
                <td>{positionWords(node)}</td>
                <td>
                  {[
                    ...connectionStatus(diagram, node.id).verified,
                    ...connectionStatus(diagram, node.id).pending,
                  ]
                    .map((n) => n.node.label)
                    .join(', ')}
                </td>
                <td>{node.verified ? 'Yes' : 'No, not checked'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
