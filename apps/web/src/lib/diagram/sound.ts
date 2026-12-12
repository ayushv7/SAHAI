import type { DiagramNode } from '@saha/shared';

/** Left–right position maps to stereo pan: x 0 → −1 (left), x 100 → +1 (right). */
export function panFor(x: number): number {
  return Math.min(Math.max((x - 50) / 50, -1), 1);
}

/** Up–down position maps to pitch: top 880 Hz, bottom 330 Hz, on a musical (log) scale. */
export function frequencyFor(y: number): number {
  const height = (100 - Math.min(Math.max(y, 0), 100)) / 100;
  return 330 * (880 / 330) ** height;
}

export type Earcon = 'wire' | 'switch' | 'dead-end' | 'warning';

export interface ToneStep {
  /** Multiple of the part's base frequency. */
  ratio: number;
  seconds: number;
  wave: OscillatorType;
}

/** Short, distinct sounds: a tick along a wire, a click-clack for a switch, a low buzz at a dead end. */
export const EARCONS: Record<Earcon, ToneStep[]> = {
  wire: [{ ratio: 1, seconds: 0.09, wave: 'triangle' }],
  switch: [
    { ratio: 1, seconds: 0.05, wave: 'square' },
    { ratio: 1.5, seconds: 0.05, wave: 'square' },
  ],
  'dead-end': [{ ratio: 0.5, seconds: 0.16, wave: 'sawtooth' }],
  warning: [
    { ratio: 1.5, seconds: 0.12, wave: 'sine' },
    { ratio: 1, seconds: 0.2, wave: 'sine' },
  ],
};

export function earconFor(arrived: DiagramNode | null): Earcon {
  if (!arrived) return 'dead-end';
  if (!arrived.verified) return 'warning';
  return arrived.kind === 'switch' ? 'switch' : 'wire';
}

type AudioContextLike = Pick<
  AudioContext,
  | 'currentTime'
  | 'destination'
  | 'createOscillator'
  | 'createGain'
  | 'createStereoPanner'
  | 'resume'
  | 'close'
>;

/** Spatial earcons with the Web Audio API. Created on a user gesture, as browsers require. */
export class DiagramSound {
  private readonly ctx: AudioContextLike;
  volume: number;

  constructor(ctx: AudioContextLike, volume = 0.4) {
    this.ctx = ctx;
    this.volume = volume;
  }

  static create(volume?: number): DiagramSound | null {
    if (typeof window === 'undefined' || !('AudioContext' in window)) return null;
    return new DiagramSound(new AudioContext(), volume);
  }

  /** Plays `earcon` placed at `at` (the part arrived at, or the current part for a dead end). */
  play(earcon: Earcon, at: Pick<DiagramNode, 'x' | 'y'>): void {
    void this.ctx.resume();
    const base = frequencyFor(at.y);
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = panFor(at.x);
    panner.connect(this.ctx.destination);
    let start = this.ctx.currentTime;
    for (const step of EARCONS[earcon]) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = step.wave;
      osc.frequency.value = base * step.ratio;
      // Short attack and decay avoid clicks.
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(this.volume, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + step.seconds);
      osc.connect(gain).connect(panner);
      osc.start(start);
      osc.stop(start + step.seconds + 0.02);
      start += step.seconds;
    }
  }

  close(): void {
    void this.ctx.close();
  }
}
