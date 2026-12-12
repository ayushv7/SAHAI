import { useEffect, useReducer } from 'react';
import { useConnectivity } from '../stores/network';
import {
  captionReducer,
  captionSocketUrl,
  initialCaptionState,
  parseCaptionMessage,
  reconnectDelay,
  type CaptionState,
} from './captions';
import { deviceLabel } from './device';

/** Subscribes to a session's live captions and reconnects until the session ends. */
export function useCaptions(sessionId: number): CaptionState {
  const [state, dispatch] = useReducer(captionReducer, initialCaptionState);
  const { server } = useConnectivity();

  useEffect(() => {
    // Without the school server there is nothing to connect to; reconnect when it returns.
    if (!server) {
      dispatch({ type: 'disconnected' });
      return;
    }
    let socket: WebSocket | null = null;
    let timer: number | undefined;
    let attempt = 0;
    let finished = false;

    const connect = () => {
      dispatch({ type: 'connecting' });
      socket = new WebSocket(
        captionSocketUrl(sessionId, window.location, deviceLabel(navigator.userAgent)),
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
  }, [sessionId, server]);

  return state;
}
