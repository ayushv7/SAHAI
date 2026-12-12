import { act } from '@testing-library/react';

/** Stands in for WebSocket; tests push server messages with `push`. */
export class FakeSocket {
  static last: FakeSocket | null = null;
  url: string;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeSocket.last = this;
  }
  close() {
    return undefined;
  }
  push(message: unknown) {
    act(() => {
      this.onmessage?.({ data: JSON.stringify(message) });
    });
  }
}
