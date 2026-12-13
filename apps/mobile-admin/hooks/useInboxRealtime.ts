import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  inboxConversationsKey,
  inboxSearchPrefix,
  inboxWaitingCountKey,
} from '@/lib/inbox-query-keys';
import { fetchInboxRealtimeToken } from '@/lib/merchant-inbox-extra-api';

export interface MobileInboxWakeupSignal {
  conversationId?: number;
  kind: 'message' | 'update';
}

const HEARTBEAT_MS = 25_000;
const BASE_RECONNECT_MS = 2_000;
const MAX_RECONNECT_MS = 30_000;

/**
 * Connects to the Cloudflare Durable Object WebSocket hub for live inbox
 * wakeups. Falls back cleanly to polling when the Worker is not configured or
 * the device is offline.
 */
export function useInboxRealtime({
  merchantId,
  enabled = true,
  onWakeup,
}: {
  merchantId: string | undefined;
  enabled?: boolean;
  onWakeup?: (signal: MobileInboxWakeupSignal) => void;
}): { connected: boolean } {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  const onWakeupRef = useRef(onWakeup);
  onWakeupRef.current = onWakeup;

  useEffect(() => {
    if (!enabled || !merchantId || typeof WebSocket === 'undefined') {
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

    const closeSocket = () => {
      if (!socket) return;
      const current = socket;
      socket = null;
      try {
        current.close();
      } catch {
        // Already closed.
      }
    };

    const scheduleReconnect = () => {
      if (cancelled) return;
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
      let ticket: Awaited<ReturnType<typeof fetchInboxRealtimeToken>>;
      try {
        ticket = await fetchInboxRealtimeToken();
      } catch {
        setConnected(false);
        scheduleReconnect();
        return;
      }
      if (cancelled) return;
      if (!ticket.enabled) {
        setConnected(false);
        return;
      }

      try {
        const ws = new WebSocket(
          `${ticket.wsUrl}?token=${encodeURIComponent(ticket.token)}`
        );
        socket = ws;

        ws.onopen = () => {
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
        };

        ws.onmessage = (event) => {
          if (typeof event.data !== 'string' || event.data === 'pong') return;
          try {
            const parsed = JSON.parse(event.data) as {
              type?: unknown;
              conversationId?: unknown;
              kind?: unknown;
            };
            if (parsed.type !== 'wakeup') return;
            const signal: MobileInboxWakeupSignal = {
              kind: parsed.kind === 'update' ? 'update' : 'message',
              ...(typeof parsed.conversationId === 'number'
                ? { conversationId: parsed.conversationId }
                : {}),
            };
            onWakeupRef.current?.(signal);
            void queryClient.invalidateQueries({
              queryKey: inboxConversationsKey(merchantId),
            });
            void queryClient.invalidateQueries({
              queryKey: inboxWaitingCountKey(merchantId),
            });
            void queryClient.invalidateQueries({
              queryKey: inboxSearchPrefix(merchantId),
            });
          } catch {
            // Ignore malformed frames.
          }
        };

        ws.onclose = () => {
          clearTimers();
          setConnected(false);
          scheduleReconnect();
        };

        ws.onerror = () => {
          closeSocket();
        };
      } catch {
        setConnected(false);
        scheduleReconnect();
      }
    };

    const appStateSub = AppState.addEventListener?.('change', (nextState) => {
      if (nextState === 'active' && !socket && !cancelled) {
        clearTimers();
        attempt = 0;
        void connect();
      }
    });

    void connect();
    return () => {
      cancelled = true;
      appStateSub?.remove();
      clearTimers();
      closeSocket();
      setConnected(false);
    };
  }, [enabled, merchantId, queryClient]);

  return { connected };
}
