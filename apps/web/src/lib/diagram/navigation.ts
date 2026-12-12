import type { Diagram, DiagramEdge, DiagramNode } from '@saha/shared';

export type Direction = 'up' | 'down' | 'left' | 'right';
export type Point = readonly [number, number];

const VECTORS: Record<Direction, Point> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

export interface Neighbor {
  node: DiagramNode;
  edge: DiagramEdge;
  /** The wire from the current part to this neighbour, including both ends. */
  points: Point[];
}

export function nodeById(diagram: Diagram, id: string): DiagramNode | undefined {
  return diagram.nodes.find((n) => n.id === id);
}

/** Parts wired directly to `id`, with the wire's path from `id` outwards. */
export function neighbors(diagram: Diagram, id: string): Neighbor[] {
  const from = nodeById(diagram, id);
  if (!from) return [];
  const out: Neighbor[] = [];
  for (const edge of diagram.edges) {
    const forward = edge.source === id;
    if (!forward && edge.target !== id) continue;
    const node = nodeById(diagram, forward ? edge.target : edge.source);
    if (!node) continue;
    const via = forward ? edge.via : [...edge.via].reverse();
    out.push({ node, edge, points: [[from.x, from.y], ...via, [node.x, node.y]] });
  }
  return out;
}

function unit([x, y]: Point): Point {
  const length = Math.hypot(x, y);
  return length === 0 ? [0, 0] : [x / length, y / length];
}

/** Direction a wire leaves the current part: its first segment. */
function leaving(points: Point[]): Point {
  const [a, b] = points;
  return a && b ? unit([b[0] - a[0], b[1] - a[1]]) : [0, 0];
}

export function pathLength(points: Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) total += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return total;
}

/** Arrow keys follow wires that leave within 60° of the arrow; the closest-aligned wins. */
const MIN_ALIGNMENT = 0.5;

export function move(diagram: Diagram, id: string, direction: Direction): Neighbor | null {
  const [dx, dy] = VECTORS[direction];
  let best: { neighbor: Neighbor; score: number; length: number } | null = null;
  for (const neighbor of neighbors(diagram, id)) {
    const [ux, uy] = leaving(neighbor.points);
    const score = ux * dx + uy * dy;
    if (score < MIN_ALIGNMENT) continue;
    const length = pathLength(neighbor.points);
    if (
      !best ||
      score > best.score + 1e-6 ||
      (Math.abs(score - best.score) < 1e-6 && length < best.length)
    ) {
      best = { neighbor, score, length };
    }
  }
  return best?.neighbor ?? null;
}

export function directionWord(points: Point[]): Direction {
  const [x, y] = leaving(points);
  if (Math.abs(x) >= Math.abs(y)) return x >= 0 ? 'right' : 'left';
  return y >= 0 ? 'down' : 'up';
}

export function positionWords({ x, y }: Pick<DiagramNode, 'x' | 'y'>): string {
  const row = y < 34 ? 'top' : y > 66 ? 'bottom' : 'middle';
  const column = x < 34 ? 'left' : x > 66 ? 'right' : 'centre';
  return row === 'middle' && column === 'centre' ? 'centre' : `${row} ${column}`;
}

/** The one spoken and shown warning, in the deck and report's wording. */
export const UNVERIFIED_WARNING = 'Unverified label — please confirm with a teacher or peer.';

/** What DiagramVoice says on arriving at a part. */
export function describeNode(diagram: Diagram, id: string): string {
  const node = nodeById(diagram, id);
  if (!node) return '';
  const links = neighbors(diagram, id).map((n) => `${directionWord(n.points)} to ${n.node.label}`);
  const parts = [
    node.verified ? '' : UNVERIFIED_WARNING,
    `${node.label}.`,
    `At the ${positionWords(node)}.`,
    links.length ? `Wires go ${links.join(', ')}.` : 'Not connected.',
  ];
  return parts.filter(Boolean).join(' ');
}

/** Separates verified connections from pending/unverified links so relationships are never overstated. */
export function connectionStatus(
  diagram: Diagram,
  id: string,
): { verified: Neighbor[]; pending: Neighbor[] } {
  const current = nodeById(diagram, id);
  const all = neighbors(diagram, id);
  if (!current) return { verified: [], pending: [] };
  const verified: Neighbor[] = [];
  const pending: Neighbor[] = [];
  for (const n of all) {
    const edgeOk = n.edge.verified !== false;
    if (current.verified && n.node.verified && edgeOk) verified.push(n);
    else pending.push(n);
  }
  return { verified, pending };
}

/** Diagram overview spoken on `O`. */
export function diagramOverview(diagram: Diagram): string {
  const verifiedCount = diagram.nodes.filter((n) => n.verified).length;
  const unverifiedCount = diagram.nodes.length - verifiedCount;
  const unverifiedEdges = diagram.edges.filter((e) => e.verified === false).length;
  const originText = diagram.origin ? ` Source status: ${diagram.origin.replace('-', ' ')}.` : '';
  const edgeNote =
    unverifiedEdges > 0 ? ` ${unverifiedEdges} connection(s) pending verification.` : '';
  return `Overview: ${diagram.title}. ${diagram.summary} ${diagram.nodes.length} parts (${verifiedCount} verified, ${unverifiedCount} unverified).${edgeNote}${originText}`;
}

/** Verification status readout spoken on `V`. */
export function nodeVerificationInfo(diagram: Diagram, node: DiagramNode): string {
  const state = node.verification_state ?? (node.verified ? 'teacher-verified' : 'ocr-checked');
  const conf =
    typeof node.confidence === 'number'
      ? ` Confidence: ${Math.round(node.confidence * 100)}%.`
      : '';
  const ocr = node.ocr_text ? ` OCR read: ${node.ocr_text}.` : '';
  const { pending } = connectionStatus(diagram, node.id);
  const pendingNote = pending.length
    ? ` Pending connections: ${pending.map((p) => p.node.label).join(', ')} (not claimed until checked).`
    : '';
  if (!node.verified) {
    return `${UNVERIFIED_WARNING} (${state}).${conf}${ocr} From page ${node.page}.${pendingNote}`;
  }
  return `Verified (${state}).${conf}${ocr} From page ${node.page}.${pendingNote}`;
}

export function deadEndMessage(direction: Direction): string {
  return `No wire goes ${direction} from here.`;
}

/** The point a fraction `t` (0–1) of the way along a polyline. */
export function pointAlong(points: Point[], t: number): Point {
  const first = points[0];
  if (!first) return [0, 0];
  const total = pathLength(points);
  let remaining = Math.min(Math.max(t, 0), 1) * total;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const segment = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (remaining <= segment) {
      const f = segment === 0 ? 0 : remaining / segment;
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    }
    remaining -= segment;
  }
  return points.at(-1) ?? first;
}
