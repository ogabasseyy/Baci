// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchToken = vi.hoisted(() => vi.fn());
vi.mock('@/lib/merchant-inbox-realtime-api', () => ({
  fetchMerchantInboxRealtimeToken: fetchToken,
}));

import { useMerchantInboxRealtime } from './use-merchant-inbox-realtime';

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

describe('useMerchantInboxRealtime', () => {
  it('connects, forwards wakeup signals, ignores pong/bad frames, and cleans up', async () => {
    fetchToken.mockResolvedValue({
      enabled: true,
      wsUrl: 'wss://rt.example.test/ws',
      token: 'web-tok',
      expiresAt: '2026-12-13T18:00:00Z',
    });
    const onWakeup = vi.fn();
    const { result, unmount } = renderHook(() =>
      useMerchantInboxRealtime(true, onWakeup)
    );

    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws = FakeWebSocket.instances[0];
    act(() => {
      ws.readyState = FakeWebSocket.OPEN;
      ws.emit('open');
    });
    expect(result.current.connected).toBe(true);

    act(() => {
      ws.emit('message', { data: 'pong' });
      ws.emit('message', { data: '{invalid' });
      ws.emit('message', {
        data: JSON.stringify({
          type: 'wakeup',
          kind: 'update',
          conversationId: 12,
        }),
      });
    });
    expect(onWakeup).toHaveBeenCalledTimes(1);
    expect(onWakeup).toHaveBeenCalledWith({
      kind: 'update',
      conversationId: 12,
    });

    unmount();
    expect(ws.closed).toBe(true);
  });

  it('stays disconnected when disabled or when server returns enabled:false', async () => {
    const disabled = renderHook(() => useMerchantInboxRealtime(false, vi.fn()));
    expect(disabled.result.current.connected).toBe(false);
    expect(fetchToken).not.toHaveBeenCalled();

    fetchToken.mockResolvedValue({ enabled: false });
    const unconfigured = renderHook(() =>
      useMerchantInboxRealtime(true, vi.fn())
    );
    await waitFor(() => expect(fetchToken).toHaveBeenCalledOnce());
    expect(unconfigured.result.current.connected).toBe(false);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('reconnects after socket close', async () => {
    vi.useFakeTimers();
    fetchToken.mockResolvedValue({
      enabled: true,
      wsUrl: 'wss://rt.example.test/ws',
      token: 'web-tok',
      expiresAt: '2026-12-13T18:00:00Z',
    });
    const { result, unmount } = renderHook(() =>
      useMerchantInboxRealtime(true, vi.fn())
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(FakeWebSocket.instances).toHaveLength(1);
    act(() => {
      FakeWebSocket.instances[0].readyState = FakeWebSocket.OPEN;
      FakeWebSocket.instances[0].emit('open');
    });
    expect(result.current.connected).toBe(true);

    act(() => FakeWebSocket.instances[0].close());
    expect(result.current.connected).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(FakeWebSocket.instances).toHaveLength(2);
    unmount();
  });

  it('retries transient null ticket failures with backoff until a ticket succeeds', async () => {
    vi.useFakeTimers();
    fetchToken.mockResolvedValueOnce(null).mockResolvedValueOnce({
      enabled: true,
      wsUrl: 'wss://rt.example.test/ws',
      token: 'recovered-tok',
      expiresAt: '2026-12-13T18:00:00Z',
    });

    const { result, unmount } = renderHook(() =>
      useMerchantInboxRealtime(true, vi.fn())
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchToken).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(FakeWebSocket.instances).toHaveLength(1);

    act(() => {
      FakeWebSocket.instances[0].readyState = FakeWebSocket.OPEN;
      FakeWebSocket.instances[0].emit('open');
    });
    expect(result.current.connected).toBe(true);
    unmount();
  });
});
