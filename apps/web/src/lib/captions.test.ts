import { describe, expect, it } from 'vitest';
import type { TranscriptLine } from '@saha/shared';
import {
  captionReducer,
  captionSocketUrl,
  initialCaptionState,
  parseCaptionMessage,
  reconnectDelay,
} from './captions';
import { deviceLabel } from './device';

const line = (seq: number, text = `line ${seq}`): TranscriptLine => ({
  seq,
  text,
  offset_ms: seq * 1000,
});

describe('captionReducer', () => {
  it('replaces lines on hello so reconnects do not duplicate', () => {
    const withLines = { ...initialCaptionState, lines: [line(1), line(2)], partial: 'half' };
    const next = captionReducer(withLines, {
      type: 'hello',
      session_id: 1,
      status: 'live',
      lines: [line(1), line(2), line(3)],
    });
    expect(next).toEqual({
      connection: 'live',
      lines: [line(1), line(2), line(3)],
      partial: '',
      devices: [],
    });
  });

  it('shows partials, then commits the final line and clears the partial', () => {
    let state = captionReducer(initialCaptionState, { type: 'partial', text: 'Ohm’s law' });
    expect(state.partial).toBe('Ohm’s law');
    state = captionReducer(state, { type: 'final', line: line(1, 'Ohm’s law says V = IR.') });
    expect(state.partial).toBe('');
    expect(state.lines.map((l) => l.text)).toEqual(['Ohm’s law says V = IR.']);
  });

  it('ignores a final line it already has', () => {
    const state = { ...initialCaptionState, lines: [line(1), line(2)] };
    expect(captionReducer(state, { type: 'final', line: line(2) }).lines).toHaveLength(2);
  });

  it('stays ended after the socket closes', () => {
    const ended = captionReducer(initialCaptionState, { type: 'end' });
    expect(captionReducer(ended, { type: 'disconnected' }).connection).toBe('ended');
    expect(captionReducer(ended, { type: 'connecting' }).connection).toBe('ended');
  });

  it('marks the connection as reconnecting when a live socket drops', () => {
    const live = { ...initialCaptionState, connection: 'live' as const };
    expect(captionReducer(live, { type: 'disconnected' }).connection).toBe('reconnecting');
  });
});

describe('parseCaptionMessage', () => {
  it('accepts well-formed messages', () => {
    expect(parseCaptionMessage('{"type":"partial","text":"hi"}')).toEqual({
      type: 'partial',
      text: 'hi',
    });
    expect(parseCaptionMessage(JSON.stringify({ type: 'final', line: line(4) }))).toEqual({
      type: 'final',
      line: line(4),
    });
    expect(parseCaptionMessage('{"type":"end"}')).toEqual({ type: 'end' });
  });

  it('rejects malformed payloads', () => {
    expect(parseCaptionMessage('not json')).toBeNull();
    expect(parseCaptionMessage('{"type":"final","line":{"seq":"1"}}')).toBeNull();
    expect(
      parseCaptionMessage('{"type":"hello","session_id":1,"status":"paused","lines":[]}'),
    ).toBeNull();
    expect(parseCaptionMessage('{"type":"mystery"}')).toBeNull();
  });
});

describe('connection helpers', () => {
  it('backs off exponentially up to 8 seconds', () => {
    expect([0, 1, 2, 3, 4, 10].map(reconnectDelay)).toEqual([500, 1000, 2000, 4000, 8000, 8000]);
  });

  it('builds the caption socket URL with the device description', () => {
    expect(captionSocketUrl(7, { protocol: 'https:', host: 'saha.local' })).toBe(
      'wss://saha.local/ws/sessions/7?device=',
    );
    expect(captionSocketUrl(7, { protocol: 'http:', host: '10.0.0.2:8000' }, 'Mac · Safari')).toBe(
      'ws://10.0.0.2:8000/ws/sessions/7?device=Mac+%C2%B7+Safari',
    );
  });
});

describe('connected devices', () => {
  const phone = { id: 'a1', label: 'Android phone · Chrome', joined_at: '2026-12-11T09:00:00Z' };

  it('parses and stores the teacher’s device list, and clears it when the class ends', () => {
    const message = parseCaptionMessage(JSON.stringify({ type: 'devices', devices: [phone] }));
    expect(message).toEqual({ type: 'devices', devices: [phone] });
    if (!message) return;
    const withDevices = captionReducer(initialCaptionState, message);
    expect(withDevices.devices).toEqual([phone]);
    expect(captionReducer(withDevices, { type: 'end' }).devices).toEqual([]);
    expect(parseCaptionMessage('{"type":"devices","devices":[{"id":1}]}')).toBeNull();
  });

  it('describes devices without identifying anyone', () => {
    expect(
      deviceLabel(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
      ),
    ).toBe('Android phone · Chrome');
    expect(
      deviceLabel(
        'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/604.1',
      ),
    ).toBe('iPad · Safari');
    expect(
      deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36 Edg/131.0'),
    ).toBe('Windows computer · Edge');
    expect(deviceLabel('curl/8.0')).toBe('Device');
  });
});
