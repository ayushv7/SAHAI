/** The address students open (or scan) to join a class, on the student server. */
export function joinUrl(sessionId: number, lanHost: string, port: number): string {
  const portPart = port === 80 ? '' : `:${port}`;
  return `http://${lanHost}${portPart}/classroom/${sessionId}`;
}

/** Four-digit class code students can type at /classroom instead of scanning. */
export function classCode(sessionId: number): string {
  return String(sessionId).padStart(4, '0');
}
