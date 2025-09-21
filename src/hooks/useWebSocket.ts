import { useEffect, useRef, useCallback } from 'react';

export interface WebSocketMessage {
  type: string;
  payload?: any;
}

export type MessageHandler = (payload: any) => void;
export type HandlersMap = Record<string, MessageHandler>;

export function useWebSocket(url: string, handlers: HandlersMap = {}) {
  const socketRef = useRef<WebSocket | null>(null);

  const send = useCallback((type: string, payload?: any) => {
    socketRef.current?.send(JSON.stringify({ type, payload }));
  }, []);

  useEffect(() => {
    const ws = new WebSocket(url);
    socketRef.current = ws;

    ws.onmessage = event => {
      try {
        const message: WebSocketMessage = JSON.parse(event.data);
        const handler = handlers[message.type];
        if (handler) {
          handler(message.payload);
        }
      } catch {
        // ignore parse errors
      }
    };

    return () => {
      ws.close();
    };
  }, [url, handlers]);

  return { send };
}
