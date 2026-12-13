'use client';

import { useEffect, useRef, useState } from 'react';
import { fetchMerchantInboxRealtimeToken } from '@/lib/merchant-inbox-realtime-api';

export interface InboxWakeupSignal {
  conversationId?: number;
  kind: 'message' | 'update';
}

const HEARTBEAT_MS = 25_000;
const BASE_RECONNECT_MS = 2_000;
const MAX_RECONNECT_MS = 30_000;

/**
 * Subscribes to the Cloudflare Durable Object wakeup hub when configured.
 * Falls back silently to polling (`connected: false`) when disabled or offline.
 */
export function useMerchantInboxRealtime(
  enabled: boolean,
  onWakeup: (signal: InboxWakeupSignal) => void
): { connected: boolean } {
  const [connected, setConnected] = useState(false);
  const onWakeupRef = useRef(onWakeup);
  onWakeupRef.current = onWakeup;

  useEffect(() => {
    if (!enabled || typeof WebSocket === 'undefined') {
      setConnected(false);
      return;
    }

    let cancelled = false;
    let socket: WebSocket | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const clearTimers = () => {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (cancelled) return;
      clearTimers();
      const delay = Math.min(
        BASE_RECONNECT_MS * 2 ** attempt,
        MAX_RECONNECT_MS
      );
      attempt = Math.min(attempt + 1, 5);
      reconnectTimer = setTimeout(() => {
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (cancelled) return;
      const ticket = await fetchMerchantInboxRealtimeToken();
      if (cancelled) return;
      if (ticket === null) {
        // Transient fetch failure (timeout, 5xx, offline): retry with backoff.
        setConnected(false);
        scheduleReconnect();
        return;
      }
      if (!ticket.enabled) {
        // Realtime explicitly disabled on the server: stay on fallback polling.
        setConnected(false);
        return;
      }

      try {
        const ws = new WebSocket(
          `${ticket.wsUrl}?token=${encodeURIComponent(ticket.token)}`
        );
        socket = ws;

        ws.addEventListener('open', () => {
          if (cancelled) {
            ws.close();
            return;
          }
          attempt = 0;
          setConnected(true);
          heartbeatTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send('ping');
            }
          }, HEARTBEAT_MS);
        });

        ws.addEventListener('message', (event) => {
          if (typeof event.data !== 'string' || event.data === 'pong') return;
          try {
            const parsed = JSON.parse(event.data) as {
              type?: unknown;
              conversationId?: unknown;
              kind?: unknown;
            };
            if (parsed.type !== 'wakeup') return;
            onWakeupRef.current({
              kind: parsed.kind === 'update' ? 'update' : 'message',
              ...(typeof parsed.conversationId === 'number'
                ? { conversationId: parsed.conversationId }
                : {}),
            });
          } catch {
            // Ignore malformed frames.
          }
        });

        ws.addEventListener('close', () => {
          clearTimers();
          setConnected(false);
          scheduleReconnect();
        });

        ws.addEventListener('error', () => {
          try {
            ws.close();
          } catch {
            // Ignore close errors.
          }
        });
      } catch {
        setConnected(false);
        scheduleReconnect();
      }
    };

    void connect();
    return () => {
      cancelled = true;
      clearTimers();
      setConnected(false);
      if (socket) {
        try {
          socket.close();
        } catch {
          // Ignore close errors.
        }
      }
    };
  }, [enabled]);

  return { connected };
}
