import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createInboxRealtimeTransport,
  parseInboxWakeupFrame,
} from './inbox-realtime-transport';

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  url: string;
  sent: string[] = [];
  closed = false;
  listeners = new Map<string, Array<(event: unknown) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, cb: (event: unknown) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(cb);
    this.listeners.set(type, list);
  }

  emit(type: string, event: unknown = {}) {
    for (const cb of this.listeners.get(type) ?? []) cb(event);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.emit('close');
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('parseInboxWakeupFrame', () => {
  it('parses valid wakeup payloads and ignores heartbeats or malformed data', () => {
    expect(parseInboxWakeupFrame('pong')).toBeNull();
    expect(parseInboxWakeupFrame(123)).toBeNull();
    expect(parseInboxWakeupFrame('{bad')).toBeNull();
    expect(parseInboxWakeupFrame(JSON.stringify({ type: 'other' }))).toBeNull();
    expect(
      parseInboxWakeupFrame(
        JSON.stringify({ type: 'wakeup', kind: 'message', conversationId: 9 })
      )
    ).toEqual({ kind: 'message', conversationId: 9 });
    expect(
      parseInboxWakeupFrame(JSON.stringify({ type: 'wakeup', kind: 'update' }))
    ).toEqual({ kind: 'update' });
  });
});

describe('createInboxRealtimeTransport', () => {
  it('opens a socket, sends heartbeats, forwards wakeups, and cleans up on stop', async () => {
    vi.useFakeTimers();
    const onConnectionChange = vi.fn();
    const onWakeup = vi.fn();
    const transport = createInboxRealtimeTransport({
      fetchTicket: vi.fn(async () => ({
        enabled: true as const,
        wsUrl: 'wss://rt.example.test/ws',
        token: 'tok-1',
      })),
      onConnectionChange,
      onWakeup,
      heartbeatMs: 5_000,
    });

    transport.start();
    await Promise.resolve();
    expect(FakeWebSocket.instances).toHaveLength(1);
    const ws = FakeWebSocket.instances[0];
    expect(ws.url).toBe('wss://rt.example.test/ws?token=tok-1');

    ws.readyState = FakeWebSocket.OPEN;
    ws.emit('open');
    expect(onConnectionChange).toHaveBeenLastCalledWith(true);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(ws.sent).toEqual(['ping']);

    ws.emit('message', { data: 'pong' });
    ws.emit('message', {
      data: JSON.stringify({
        type: 'wakeup',
        kind: 'update',
        conversationId: 4,
      }),
    });
    expect(onWakeup).toHaveBeenCalledTimes(1);
    expect(onWakeup).toHaveBeenCalledWith({
      kind: 'update',
      conversationId: 4,
    });

    transport.stop();
    expect(ws.closed).toBe(true);
    expect(onConnectionChange).toHaveBeenLastCalledWith(false);
  });

  it('stays disconnected without reconnecting when server returns enabled:false', async () => {
    vi.useFakeTimers();
    const fetchTicket = vi.fn(async () => ({ enabled: false as const }));
    const onConnectionChange = vi.fn();
    const transport = createInboxRealtimeTransport({
      fetchTicket,
      onConnectionChange,
      onWakeup: vi.fn(),
    });

    transport.start();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(fetchTicket).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(onConnectionChange).toHaveBeenLastCalledWith(false);
    transport.stop();
  });

  it('backs off on null/rejected tickets and allows immediate reconnectNow', async () => {
    vi.useFakeTimers();
    const fetchTicket = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        enabled: true as const,
        wsUrl: 'wss://rt.example.test/ws',
        token: 'tok-ok',
      });
    const transport = createInboxRealtimeTransport({
      fetchTicket,
      onConnectionChange: vi.fn(),
      onWakeup: vi.fn(),
      baseReconnectMs: 2_000,
    });

    transport.start();
    await Promise.resolve();
    expect(fetchTicket).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchTicket).toHaveBeenCalledTimes(2);

    // Immediate foreground reconnect bypasses the 4s backoff timer.
    transport.reconnectNow();
    await Promise.resolve();
    expect(fetchTicket).toHaveBeenCalledTimes(3);
    expect(FakeWebSocket.instances).toHaveLength(1);
    transport.stop();
  });
});
