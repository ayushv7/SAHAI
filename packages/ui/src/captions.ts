import type { CaptionMessage, ConnectedDevice, TranscriptLine } from '@saha/shared';

export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'ended';

export interface CaptionState {
  connection: ConnectionStatus;
  lines: TranscriptLine[];
  partial: string;
  /** Teacher screens only. */
  devices: ConnectedDevice[];
}

export type CaptionAction = CaptionMessage | { type: 'connecting' } | { type: 'disconnected' };

export const initialCaptionState: CaptionState = {
  connection: 'connecting',
  lines: [],
  partial: '',
  devices: [],
};

export function captionReducer(state: CaptionState, action: CaptionAction): CaptionState {
  switch (action.type) {
    case 'connecting':
      return state.connection === 'ended' ? state : { ...state, connection: 'connecting' };
    case 'disconnected':
      return state.connection === 'ended' ? state : { ...state, connection: 'reconnecting' };
    case 'hello':
      // The server replays every saved line on (re)connect, so this replaces what we had.
      return {
        ...state,
        connection: action.status === 'live' ? 'live' : 'ended',
        lines: action.lines,
        partial: '',
      };
    case 'partial':
      return { ...state, partial: action.text };
    case 'final': {
      const last = state.lines.at(-1);
      if (last && action.line.seq <= last.seq) return { ...state, partial: '' };
      return { ...state, lines: [...state.lines, action.line], partial: '' };
    }
    case 'end':
      return { ...state, connection: 'ended', partial: '', devices: [] };
    case 'devices':
      return { ...state, devices: action.devices };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isLine(value: unknown): value is TranscriptLine {
  return (
    isRecord(value) &&
    typeof value.seq === 'number' &&
    typeof value.text === 'string' &&
    typeof value.offset_ms === 'number'
  );
}

function isDevice(value: unknown): value is ConnectedDevice {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.label === 'string' &&
    typeof value.joined_at === 'string'
  );
}

/** Validates a WebSocket payload; returns null for anything we do not understand. */
export function parseCaptionMessage(raw: string): CaptionMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  switch (value.type) {
    case 'hello':
      return typeof value.session_id === 'number' &&
        (value.status === 'live' || value.status === 'ended') &&
        Array.isArray(value.lines) &&
        value.lines.every(isLine)
        ? {
            type: 'hello',
            session_id: value.session_id,
            status: value.status,
            lines: value.lines,
          }
        : null;
    case 'partial':
      return typeof value.text === 'string' ? { type: 'partial', text: value.text } : null;
    case 'final':
      return isLine(value.line) ? { type: 'final', line: value.line } : null;
    case 'end':
      return { type: 'end' };
    case 'devices':
      return Array.isArray(value.devices) && value.devices.every(isDevice)
        ? { type: 'devices', devices: value.devices }
        : null;
    default:
      return null;
  }
}

/** Exponential back-off for reconnects: 0.5s, 1s, 2s … capped at 8s. */
export function reconnectDelay(attempt: number): number {
  return Math.min(500 * 2 ** attempt, 8000);
}

export function captionSocketUrl(
  sessionId: number,
  location: Pick<Location, 'protocol' | 'host'>,
  device = '',
) {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const query = new URLSearchParams({ device });
  return `${scheme}://${location.host}/ws/sessions/${sessionId}?${query.toString()}`;
}
