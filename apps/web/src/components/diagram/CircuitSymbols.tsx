import type { DiagramNode } from '@saha/shared';

/** Schematic symbols for circuits, ray optics and 2D graphs. Decorative: the widget speaks. */
export function CircuitSymbol({ node }: { node: DiagramNode }) {
  const { x, y, kind } = node;
  switch (kind) {
    case 'battery':
    case 'cell':
      // Long and short plates across a vertical wire.
      return (
        <g className="symbol">
          <rect x={x - 6} y={y - 4} width={12} height={8} className="symbol__gap" />
          <line x1={x - 6} y1={y - 2} x2={x + 6} y2={y - 2} />
          <line x1={x - 3} y1={y + 2} x2={x + 3} y2={y + 2} className="symbol__thick" />
        </g>
      );
    case 'switch':
      return (
        <g className="symbol">
          <rect x={x - 6} y={y - 4} width={12} height={8} className="symbol__gap" />
          <circle cx={x - 5} cy={y} r={1.2} />
          <circle cx={x + 5} cy={y} r={1.2} />
          <line x1={x - 5} y1={y} x2={x + 4} y2={y - 5} />
        </g>
      );
    case 'bulb':
      return (
        <g className="symbol">
          <circle cx={x} cy={y} r={5} className="symbol__fill" />
          <line x1={x - 3.5} y1={y - 3.5} x2={x + 3.5} y2={y + 3.5} />
          <line x1={x - 3.5} y1={y + 3.5} x2={x + 3.5} y2={y - 3.5} />
        </g>
      );
    case 'ammeter':
    case 'voltmeter':
      return (
        <g className="symbol">
          <circle cx={x} cy={y} r={5.5} className="symbol__fill" />
          <text x={x} y={y + 1.5} textAnchor="middle" className="symbol__letter">
            {kind === 'ammeter' ? 'A' : 'V'}
          </text>
        </g>
      );
    case 'resistor':
      return (
        <g className="symbol">
          <rect x={x - 3} y={y - 8} width={6} height={16} className="symbol__fill" />
        </g>
      );
    case 'lens':
      return (
        <g className="symbol">
          <ellipse cx={x} cy={y} rx={2.5} ry={8} className="symbol__fill" />
        </g>
      );
    case 'mirror':
      return (
        <g className="symbol">
          <line x1={x} y1={y - 8} x2={x} y2={y + 8} className="symbol__thick" />
          <line x1={x} y1={y - 6} x2={x + 2.5} y2={y - 4} />
          <line x1={x} y1={y} x2={x + 2.5} y2={y + 2} />
          <line x1={x} y1={y + 6} x2={x + 2.5} y2={y + 8} />
        </g>
      );
    case 'ray':
    case 'wire':
      return (
        <g className="symbol">
          <line x1={x - 5} y1={y} x2={x + 5} y2={y} />
        </g>
      );
    case 'axis':
      return (
        <g className="symbol">
          <line x1={x - 6} y1={y} x2={x + 6} y2={y} />
          <line x1={x} y1={y - 6} x2={x} y2={y + 6} />
        </g>
      );
    case 'junction':
    case 'point':
      return (
        <g className="symbol">
          <circle cx={x} cy={y} r={1.8} className="symbol__dot" />
        </g>
      );
    case 'process':
    case 'block':
    case 'legend':
      return (
        <g className="symbol">
          <rect x={x - 6} y={y - 4} width={12} height={8} rx={1} className="symbol__fill" />
        </g>
      );
    case 'decision':
      return (
        <g className="symbol">
          <polygon
            points={`${x},${y - 5.5} ${x + 6},${y} ${x},${y + 5.5} ${x - 6},${y}`}
            className="symbol__fill"
          />
        </g>
      );
    case 'start_end':
      return (
        <g className="symbol">
          <rect x={x - 6} y={y - 3.5} width={12} height={7} rx={3.5} className="symbol__fill" />
        </g>
      );
    case 'node':
    case 'organ':
    case 'structure':
      return (
        <g className="symbol">
          <circle cx={x} cy={y} r={4.5} className="symbol__fill" />
        </g>
      );
    case 'arrow':
      return (
        <g className="symbol">
          <line x1={x - 5} y1={y} x2={x + 5} y2={y} />
          <polyline points={`${x + 2},${y - 2.5} ${x + 5},${y} ${x + 2},${y + 2.5}`} />
        </g>
      );
    case 'label':
    case 'unknown':
    case 'other':
      return (
        <g className="symbol">
          <rect x={x - 4.5} y={y - 4.5} width={9} height={9} rx={1.5} className="symbol__fill" />
        </g>
      );
  }
}

/** Where a part's drawn label sits, so it does not cover its wires or other labels. */
export function labelAnchor(node: DiagramNode): {
  x: number;
  y: number;
  anchor: 'start' | 'end' | 'middle';
} {
  if (node.x <= 15) return { x: node.x + 8, y: node.y + 1.5, anchor: 'start' };
  if (node.x >= 85) return { x: node.x + 11, y: node.y + 1.5, anchor: 'start' };
  if (node.kind === 'resistor') return { x: node.x - 6, y: node.y + 1.5, anchor: 'end' };
  return { x: node.x, y: node.y + (node.y < 50 ? -8 : 11), anchor: 'middle' };
}
