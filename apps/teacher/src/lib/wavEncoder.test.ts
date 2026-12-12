import { describe, expect, it } from 'vitest';
import { concatFloat32, downsampleTo16k, encodeWav16k, rmsLevel } from '@saha/ui/wavEncoder';

describe('wavEncoder', () => {
  it('concatenates PCM buffers and computes RMS level', () => {
    const a = new Float32Array([0, 0]);
    const b = new Float32Array([0.5, -0.5]);
    const joined = concatFloat32([a, b]);
    expect(Array.from(joined)).toEqual([0, 0, 0.5, -0.5]);
    expect(rmsLevel(a)).toBe(0);
    expect(rmsLevel(joined)).toBeGreaterThan(0.5);
  });

  it('downsamples 48 kHz audio to 16 kHz mono', () => {
    const input = new Float32Array(4800).fill(0.25);
    const out = downsampleTo16k(input, 48_000);
    expect(out).toHaveLength(1600);
    expect(out[0]).toBeCloseTo(0.25);
  });

  it('writes a valid 16 kHz 16-bit PCM RIFF WAVE header', async () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const wav = encodeWav16k(samples);
    expect(wav.type).toBe('audio/wav');
    const bytes = new Uint8Array(await wav.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const tag = (start: number) => String.fromCharCode(...bytes.slice(start, start + 4));

    expect(tag(0)).toBe('RIFF');
    expect(tag(8)).toBe('WAVE');
    expect(tag(12)).toBe('fmt ');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(34, true)).toBe(16); // bits per sample
    expect(tag(36)).toBe('data');
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
    expect(bytes.length).toBe(44 + samples.length * 2);
  });
});
