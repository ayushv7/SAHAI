import { describe, expect, it, vi } from 'vitest';
import type { Diagram } from '@saha/shared';
import {
  deadEndMessage,
  describeNode,
  move,
  neighbors,
  pointAlong,
  positionWords,
  UNVERIFIED_WARNING,
  type Direction,
} from './navigation';
import { DiagramSound, EARCONS, earconFor, frequencyFor, panFor } from './sound';
import { sampleDiagrams } from '../../test/fixtures';

const diagram = sampleDiagrams.diagrams[0] as Diagram;
const node = (id: string) => {
  const found = diagram.nodes.find((n) => n.id === id);
  if (!found) throw new Error(id);
  return found;
};
const go = (from: string, direction: Direction) => move(diagram, from, direction)?.node.id ?? null;

describe('DiagramVoice navigation', () => {
  it('follows the direction a wire leaves the part, not where the other end is', () => {
    // The cell's wire to the switch leaves upwards, then turns right.
    expect(go('cell', 'up')).toBe('switch');
    expect(go('cell', 'down')).toBe('bulb');
    expect(go('switch', 'left')).toBe('cell');
    expect(go('switch', 'right')).toBe('junction-top');
  });

  it('chooses between branches at a junction', () => {
    expect(go('junction-top', 'down')).toBe('r1');
    expect(go('junction-top', 'right')).toBe('r2');
    expect(go('r2', 'up')).toBe('junction-top');
    expect(go('r2', 'down')).toBe('junction-bottom');
  });

  it('reports dead ends', () => {
    expect(go('cell', 'left')).toBeNull();
    expect(go('r2', 'right')).toBeNull();
    expect(deadEndMessage('left')).toBe('No wire goes left from here.');
  });

  it('can walk round the loop with arrow keys, back to the cell', () => {
    const seen = new Set<string>(['cell']);
    let at = 'cell';
    for (const d of ['up', 'right', 'down', 'down', 'left', 'left'] as Direction[]) {
      at = go(at, d) ?? at;
      seen.add(at);
    }
    expect(at).toBe('cell');
    expect(seen).toEqual(
      new Set(['cell', 'switch', 'junction-top', 'r1', 'junction-bottom', 'bulb']),
    );
  });

  it('describes position and connections, warning first for unverified labels', () => {
    expect(positionWords(node('cell'))).toBe('middle left');
    expect(positionWords(node('switch'))).toBe('top centre');
    expect(describeNode(diagram, 'switch')).toBe(
      'Switch. At the top centre. Wires go left to Cell, right to Junction where the branches split.',
    );
    expect(describeNode(diagram, 'r2').startsWith(UNVERIFIED_WARNING)).toBe(true);
    expect(neighbors(diagram, 'r2').map((n) => n.points.length)).toEqual([3, 3]);
  });

  it('finds points along a bent wire for the focus ring', () => {
    const wire = [
      [10, 50],
      [10, 15],
      [35, 15],
    ] as const;
    expect(pointAlong([...wire], 0)).toEqual([10, 50]);
    expect(pointAlong([...wire], 0.5)).toEqual([10, 20]);
    expect(pointAlong([...wire], 1)).toEqual([35, 15]);
  });
});

describe('spatial audio', () => {
  it('pans left to right and pitches by height', () => {
    expect([0, 50, 100].map(panFor)).toEqual([-1, 0, 1]);
    expect(frequencyFor(0)).toBeCloseTo(880);
    expect(frequencyFor(100)).toBeCloseTo(330);
    expect(frequencyFor(15)).toBeGreaterThan(frequencyFor(85));
  });

  it('chooses earcons for wires, switches, dead ends and unverified labels', () => {
    expect(earconFor(node('bulb'))).toBe('wire');
    expect(earconFor(node('switch'))).toBe('switch');
    expect(earconFor(node('r2'))).toBe('warning');
    expect(earconFor(null)).toBe('dead-end');
  });

  it('plays each earcon step at the part’s pan and pitch', () => {
    const oscillators: { type: string; frequency: { value: number } }[] = [];
    const param = () => ({
      value: 0,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    });
    const connectable = <T extends object>(extra: T) => ({
      ...extra,
      connect: vi.fn((n: unknown) => n),
    });
    const panner = connectable({ pan: param() });
    const ctx = {
      currentTime: 0,
      destination: {},
      resume: vi.fn(() => Promise.resolve()),
      close: vi.fn(() => Promise.resolve()),
      createStereoPanner: () => panner,
      createGain: () => connectable({ gain: param() }),
      createOscillator: () => {
        const osc = connectable({
          type: 'sine',
          frequency: { value: 0 },
          start: vi.fn(),
          stop: vi.fn(),
        });
        oscillators.push(osc);
        return osc;
      },
    };
    new DiagramSound(ctx as unknown as AudioContext).play('switch', node('r2'));
    expect(panner.pan.value).toBeCloseTo(panFor(90));
    expect(oscillators).toHaveLength(EARCONS.switch.length);
    expect(oscillators.map((o) => Math.round(o.frequency.value))).toEqual(
      EARCONS.switch.map((s) => Math.round(frequencyFor(50) * s.ratio)),
    );
  });
});
