import { useEffect, useReducer } from 'react';
import {
  captionReducer,
  initialCaptionState,
  parseCaptionMessage,
  reconnectDelay,
  type CaptionState,
} from '@saha/ui/captions';

/**
 * The teacher's view of a live class: caption lines and joined devices, read by the teacher server
 * from the shared database. Reconnects until the class ends.
 */
export function useMonitor(sessionId: number): CaptionState {
  const [state, dispatch] = useReducer(captionReducer, initialCaptionState);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let timer: number | undefined;
    let attempt = 0;
    let finished = false;
    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';

    const connect = () => {
      dispatch({ type: 'connecting' });
      socket = new WebSocket(
        `${scheme}://${window.location.host}/ws/teacher/sessions/${sessionId}`,
      );
      socket.onopen = () => {
        attempt = 0;
      };
      socket.onmessage = (event: MessageEvent<string>) => {
        const message = parseCaptionMessage(event.data);
        if (!message) return;
        if (message.type === 'end' || (message.type === 'hello' && message.status === 'ended')) {
          finished = true;
        }
        dispatch(message);
      };
      socket.onclose = () => {
        if (finished) return;
        dispatch({ type: 'disconnected' });
        timer = window.setTimeout(connect, reconnectDelay(attempt));
        attempt += 1;
      };
    };

    connect();
    return () => {
      finished = true;
      window.clearTimeout(timer);
      socket?.close();
    };
  }, [sessionId]);

  return state;
}
