import type { SessionStatus, TranscriptLine } from './api';

/** Messages the server pushes over WS /ws/sessions/{id}. */
export type CaptionMessage =
  | { type: 'hello'; session_id: number; status: SessionStatus; lines: TranscriptLine[] }
  | { type: 'partial'; text: string }
  | { type: 'final'; line: TranscriptLine }
  | { type: 'end' }
  /** Teacher screens only: the student devices currently connected. */
  | { type: 'devices'; devices: ConnectedDevice[] };

export interface ConnectedDevice {
  id: string;
  /** Short description such as "Android phone · Chrome"; never a name. */
  label: string;
  joined_at: string;
}
