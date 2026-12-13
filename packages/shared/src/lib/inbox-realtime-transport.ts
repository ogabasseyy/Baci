export interface InboxRealtimeWakeupSignal {
  conversationId?: number;
  kind: 'message' | 'update';
}

export type InboxRealtimeTicket =
  | { enabled: false }
  | { enabled: true; wsUrl: string; token: string };

export interface InboxRealtimeTransport {
  start: () => void;
  reconnectNow: () => void;
  stop: () => void;
}

export interface InboxRealtimeTransportOptions {
  fetchTicket: () => Promise<InboxRealtimeTicket | null>;
  onConnectionChange: (connected: boolean) => void;
  onWakeup: (signal: InboxRealtimeWakeupSignal) => void;
  heartbeatMs?: number;
  baseReconnectMs?: number;
  maxReconnectMs?: number;
}

const DEFAULT_HEARTBEAT_MS = 25_000;
const DEFAULT_BASE_RECONNECT_MS = 2_000;
const DEFAULT_MAX_RECONNECT_MS = 30_000;
const MAX_BACKOFF_EXPONENT = 5;

/** Parses a realtime wakeup WebSocket frame, ignoring heartbeats and malformed payloads. */
export function parseInboxWakeupFrame(
  data: unknown
): InboxRealtimeWakeupSignal | null {
  if (typeof data !== 'string' || data === 'pong') return null;
  try {
    const parsed = JSON.parse(data) as {
      type?: unknown;
      conversationId?: unknown;
      kind?: unknown;
    };
    if (parsed.type !== 'wakeup') return null;
    return {
      kind: parsed.kind === 'update' ? 'update' : 'message',
      ...(typeof parsed.conversationId === 'number'
        ? { conversationId: parsed.conversationId }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Shared Cloudflare Durable Object WebSocket wakeup transport for web and
 * mobile-admin inbox hooks: ticket exchange, heartbeat pings, exponential
 * reconnect backoff, and wakeup frame parsing.
 */
export function createInboxRealtimeTransport(
  options: InboxRealtimeTransportOptions
): InboxRealtimeTransport {
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const baseReconnectMs = options.baseReconnectMs ?? DEFAULT_BASE_RECONNECT_MS;
  const maxReconnectMs = options.maxReconnectMs ?? DEFAULT_MAX_RECONNECT_MS;

  let stopped = false;
  let connecting = false;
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
    if (stopped) return;
    clearTimers();
    const delay = Math.min(baseReconnectMs * 2 ** attempt, maxReconnectMs);
    attempt = Math.min(attempt + 1, MAX_BACKOFF_EXPONENT);
    reconnectTimer = setTimeout(() => {
      void connect();
    }, delay);
  };

  const connect = async () => {
    if (stopped || connecting || typeof WebSocket === 'undefined') return;
    connecting = true;
    let ticket: InboxRealtimeTicket | null;
    try {
      ticket = await options.fetchTicket();
    } catch {
      connecting = false;
      if (!stopped) {
        options.onConnectionChange(false);
        scheduleReconnect();
      }
      return;
    }
    connecting = false;
    if (stopped) return;

    if (ticket === null) {
      options.onConnectionChange(false);
      scheduleReconnect();
      return;
    }
    if (!ticket.enabled) {
      options.onConnectionChange(false);
      return;
    }

    try {
      const ws = new WebSocket(
        `${ticket.wsUrl}?token=${encodeURIComponent(ticket.token)}`
      );
      socket = ws;

      const handleOpen = () => {
        if (stopped || socket !== ws) {
          ws.close();
          return;
        }
        attempt = 0;
        options.onConnectionChange(true);
        heartbeatTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send('ping');
          }
        }, heartbeatMs);
      };

      const handleMessage = (event: { data: unknown }) => {
        const signal = parseInboxWakeupFrame(event.data);
        if (signal) options.onWakeup(signal);
      };

      const handleClose = () => {
        if (stopped || socket !== ws) return;
        socket = null;
        clearTimers();
        options.onConnectionChange(false);
        scheduleReconnect();
      };

      const handleError = () => {
        try {
          ws.close();
        } catch {
          if (socket === ws) {
            socket = null;
            clearTimers();
            options.onConnectionChange(false);
            scheduleReconnect();
          }
        }
      };

      if (typeof ws.addEventListener === 'function') {
        ws.addEventListener('open', handleOpen);
        ws.addEventListener('message', handleMessage);
        ws.addEventListener('close', handleClose);
        ws.addEventListener('error', handleError);
      } else {
        ws.onopen = handleOpen;
        ws.onmessage = handleMessage;
        ws.onclose = handleClose;
        ws.onerror = handleError;
      }
    } catch {
      options.onConnectionChange(false);
      scheduleReconnect();
    }
  };

  return {
    start() {
      stopped = false;
      void connect();
    },
    reconnectNow() {
      if (stopped || socket || connecting) return;
      clearTimers();
      attempt = 0;
      void connect();
    },
    stop() {
      stopped = true;
      clearTimers();
      closeSocket();
      options.onConnectionChange(false);
    },
  };
}
