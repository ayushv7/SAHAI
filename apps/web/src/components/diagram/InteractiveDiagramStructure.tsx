import { useId, useMemo } from 'react';
import type { Diagram, DiagramEdge, DiagramNode } from '@saha/shared';

interface PositionedNode {
  node: DiagramNode;
  cx: number;
  cy: number;
  w: number;
  h: number;
}

const VIEW_W = 680;
const VIEW_H = 380;
const PAD_X = 88;
const PAD_Y = 58;

function computeNodePositions(nodes: DiagramNode[]): PositionedNode[] {
  if (nodes.length === 0) return [];
  const raw = nodes.map((node, idx) => {
    const hasCoords = Number.isFinite(node.x) && Number.isFinite(node.y);
    const nx = hasCoords ? Math.max(6, Math.min(94, node.x)) : 20 + (idx % 3) * 30;
    const ny = hasCoords ? Math.max(10, Math.min(90, node.y)) : 25 + Math.floor(idx / 3) * 32;
    const labelLen = Math.min(18, Math.max(6, (node.label || '').length));
    const w = Math.max(88, Math.min(144, 28 + labelLen * 6.4));
    const h = 42;
    return {
      node,
      cx: PAD_X + ((nx - 6) / 88) * (VIEW_W - PAD_X * 2),
      cy: PAD_Y + ((ny - 10) / 80) * (VIEW_H - PAD_Y * 2),
      w,
      h,
    };
  });

  // Generous overlap separation so nodes and edge labels stay cleanly readable.
  for (let step = 0; step < 24; step += 1) {
    for (let i = 0; i < raw.length; i += 1) {
      for (let j = i + 1; j < raw.length; j += 1) {
        const a = raw[i];
        const b = raw[j];
        if (!a || !b) continue;
        const dx = b.cx - a.cx;
        const dy = b.cy - a.cy;
        const minDx = (a.w + b.w) * 0.5 + 36;
        const minDy = (a.h + b.h) * 0.5 + 36;
        if (Math.abs(dx) < minDx && Math.abs(dy) < minDy) {
          const pushX = dx >= 0 ? (minDx - dx) * 0.3 : (-minDx - dx) * 0.3;
          const pushY = dy >= 0 ? (minDy - dy) * 0.3 : (-minDy - dy) * 0.3;
          if (Math.abs(dx) > Math.abs(dy) * 0.6) {
            a.cx -= pushX;
            b.cx += pushX;
          } else {
            a.cy -= pushY;
            b.cy += pushY;
          }
          a.cx = Math.max(a.w / 2 + 10, Math.min(VIEW_W - a.w / 2 - 10, a.cx));
          b.cx = Math.max(b.w / 2 + 10, Math.min(VIEW_W - b.w / 2 - 10, b.cx));
          a.cy = Math.max(a.h / 2 + 12, Math.min(VIEW_H - a.h / 2 - 12, a.cy));
          b.cy = Math.max(b.h / 2 + 12, Math.min(VIEW_H - b.h / 2 - 12, b.cy));
        }
      }
    }
  }
  return raw;
}

function edgeToneClass(edge: DiagramEdge): string {
  switch (edge.verification_status) {
    case 'visually_verified':
    case 'teacher_verified':
      return 'verified';
    case 'geometric_supported':
      return 'geometric';
    case 'model_inferred':
      return 'inferred';
    default:
      return edge.verified ? 'verified' : 'uncertain';
  }
}

/**
 * Interactive diagrammatic structure rendered directly from verified components & edges.
 * Users can click or tab through nodes and connections with live highlighting and speech readout.
 */
export function InteractiveDiagramStructure({
  diagram,
  selectedNodeId,
  selectedEdgeId,
  onSelectNode,
  onSelectEdge,
}: {
  diagram: Diagram;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
}) {
  const uid = useId();
  const positioned = useMemo(() => computeNodePositions(diagram.nodes), [diagram.nodes]);
  const posById = useMemo(
    () => new Map(positioned.map((item) => [item.node.id, item])),
    [positioned],
  );

  if (positioned.length === 0) {
    return null;
  }

  const isCloud = Boolean(diagram.model_id?.startsWith('online:'));

  return (
    <div
      className="interactive-diagram"
      role="region"
      aria-label={`Interactive diagrammatic structure for ${diagram.visible_title || diagram.title}`}
    >
      <div className="interactive-diagram__head">
        <div>
          <strong>Interactive diagrammatic structure</strong>{' '}
          <span className="diagram-badge diagram-badge--neutral">
            {isCloud
              ? `Open-Source Cloud (${diagram.model_id?.replace(/^online:/, '')})`
              : 'Local AI graph'}
          </span>
        </div>
        {(selectedNodeId || selectedEdgeId) && (
          <button
            type="button"
            className="button button--secondary button--compact"
            onClick={() => {
              onSelectNode(null);
              onSelectEdge(null);
            }}
          >
            Clear selection
          </button>
        )}
      </div>

      <svg
        className="interactive-diagram__svg"
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        aria-label={`Interactive node-and-connection graph with ${diagram.nodes.length} components and ${diagram.edges.length} connections`}
      >
        <defs>
          <marker
            id={`${uid}-arrow`}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" className="interactive-diagram__arrow" />
          </marker>
        </defs>

        {diagram.edges.map((edge) => {
          const src = posById.get(edge.source);
          const dst = posById.get(edge.target);
          if (!src || !dst) return null;
          const dx = dst.cx - src.cx;
          const dy = dst.cy - src.cy;
          const dist = Math.hypot(dx, dy) || 1;
          const startPad = Math.min(src.w * 0.44, 34);
          const endPad = Math.min(dst.w * 0.44, 36);
          const x1 = src.cx + (dx / dist) * startPad;
          const y1 = src.cy + (dy / dist) * startPad * 0.72;
          const x2 = dst.cx - (dx / dist) * endPad;
          const y2 = dst.cy - (dy / dist) * endPad * 0.72;
          const midX = (x1 + x2) / 2;
          const midY = (y1 + y2) / 2;
          const tone = edgeToneClass(edge);
          const selected =
            selectedEdgeId === edge.id ||
            (selectedNodeId !== null &&
              (edge.source === selectedNodeId || edge.target === selectedNodeId));
          const directed = edge.direction === 'forward' || edge.direction === 'both';

          return (
            <g
              key={edge.id}
              className={`interactive-diagram__edge interactive-diagram__edge--${tone}${
                selected ? ' is-selected' : ''
              }`}
              role="button"
              tabIndex={0}
              aria-pressed={selectedEdgeId === edge.id}
              aria-label={`Diagram link: ${src.node.label} to ${dst.node.label}${
                edge.connection_type ? `, ${edge.connection_type}` : ''
              }`}
              onClick={() => {
                onSelectEdge(edge.id);
                onSelectNode(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectEdge(edge.id);
                  onSelectNode(null);
                }
              }}
            >
              <line x1={x1} y1={y1} x2={x2} y2={y2} className="interactive-diagram__edge-hit" />
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                strokeDasharray={tone === 'uncertain' || tone === 'inferred' ? '6 4' : undefined}
                markerEnd={directed ? `url(#${uid}-arrow)` : undefined}
                markerStart={edge.direction === 'both' ? `url(#${uid}-arrow)` : undefined}
                className="interactive-diagram__edge-line"
              />
              {edge.connection_type &&
                (() => {
                  const shortConn = edge.connection_type.slice(0, 14);
                  const pillW = Math.max(44, shortConn.length * 6 + 12);
                  return (
                    <>
                      <rect
                        x={midX - pillW / 2}
                        y={midY - 9}
                        width={pillW}
                        height={16}
                        rx={6}
                        fill="var(--sheet)"
                        stroke="var(--rule)"
                        strokeWidth={1}
                      />
                      <text
                        x={midX}
                        y={midY + 2}
                        textAnchor="middle"
                        className="interactive-diagram__edge-label"
                      >
                        {shortConn}
                      </text>
                    </>
                  );
                })()}
            </g>
          );
        })}

        {positioned.map(({ node, cx, cy, w, h }) => {
          const selected = selectedNodeId === node.id;
          const isCircle =
            node.kind === 'ammeter' || node.kind === 'voltmeter' || node.kind === 'bulb';
          const shortLabel = node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label;
          return (
            <g
              key={node.id}
              className={`interactive-diagram__node${selected ? ' is-selected' : ''}${
                node.uncertain ? ' is-uncertain' : ''
              }`}
              role="button"
              tabIndex={0}
              aria-pressed={selected}
              aria-label={`Diagram node: ${node.label} (${node.kind}) — ${node.detail}`}
              onClick={() => {
                onSelectNode(node.id);
                onSelectEdge(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectNode(node.id);
                  onSelectEdge(null);
                }
              }}
            >
              {isCircle ? (
                <circle cx={cx} cy={cy} r={26} className="interactive-diagram__node-shape" />
              ) : (
                <rect
                  x={cx - w / 2}
                  y={cy - h / 2}
                  width={w}
                  height={h}
                  rx={node.kind === 'battery' ? 4 : 10}
                  className="interactive-diagram__node-shape"
                />
              )}
              <text
                x={cx}
                y={cy - 2}
                textAnchor="middle"
                className="interactive-diagram__node-title"
              >
                {shortLabel}
              </text>
              <text
                x={cx}
                y={cy + 13}
                textAnchor="middle"
                className="interactive-diagram__node-kind"
              >
                {node.kind}
              </text>
            </g>
          );
        })}
      </svg>

      <p className="field__hint interactive-diagram__legend">
        Click or tab any shape or line above to inspect parts. Solid lines mark geometric/verified
        paths; dashed lines mark inferred or uncertain connections.
      </p>
    </div>
  );
}
