import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchToken: vi.fn(),
  addAppStateListener: vi.fn(() => ({ remove: vi.fn() })),
}));

vi.mock('react-native', () => ({
  AppState: { addEventListener: mocks.addAppStateListener },
}));
vi.mock('@/lib/merchant-inbox-extra-api', () => ({
  fetchInboxRealtimeToken: mocks.fetchToken,
}));

import { useInboxRealtime } from './useInboxRealtime';

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  url: string;
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.onclose?.();
  }

  triggerOpen() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  triggerMessage(data: unknown) {
    this.onmessage?.({ data });
  }
}

function setup(
  props: {
    merchantId?: string;
    enabled?: boolean;
    onWakeup?: (signal: {
      conversationId?: number;
      kind: 'message' | 'update';
    }) => void;
  } = {}
) {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    () =>
      useInboxRealtime({
        merchantId: 'merchantId' in props ? props.merchantId : 'm1',
        enabled: props.enabled,
        onWakeup: props.onWakeup,
      }),
    { wrapper }
  );
  return { ...hook, client };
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

describe('useInboxRealtime', () => {
  it('connects with the ticket, forwards wakeups, invalidates queries, and cleans up on unmount', async () => {
    mocks.fetchToken.mockResolvedValue({
      enabled: true,
      wsUrl: 'wss://rt.example.test/ws',
      token: 'tok-123',
      expiresAt: '2026-12-13T18:00:00Z',
    });
    const onWakeup = vi.fn();
    const { result, client, unmount } = setup({ onWakeup });
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws = FakeWebSocket.instances[0];
    expect(ws.url).toBe('wss://rt.example.test/ws?token=tok-123');

    act(() => ws.triggerOpen());
    expect(result.current.connected).toBe(true);

    // Pong and malformed frames are ignored.
    act(() => {
      ws.triggerMessage('pong');
      ws.triggerMessage('not-json');
    });
    expect(onWakeup).not.toHaveBeenCalled();

    act(() => {
      ws.triggerMessage(
        JSON.stringify({ type: 'wakeup', kind: 'message', conversationId: 42 })
      );
    });
    expect(onWakeup).toHaveBeenCalledWith({
      kind: 'message',
      conversationId: 42,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['inbox-conversations', 'm1'],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['inbox-waiting-count', 'm1'],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['inbox-search', 'm1'],
    });

    unmount();
    expect(ws.closed).toBe(true);
  });

  it('stays disconnected without opening a socket when disabled by server', async () => {
    mocks.fetchToken.mockResolvedValue({ enabled: false });
    const { result } = setup();

    await waitFor(() => expect(mocks.fetchToken).toHaveBeenCalledOnce());
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(result.current.connected).toBe(false);
  });

  it('reconnects with backoff after token fetch error or socket close', async () => {
    vi.useFakeTimers();
    mocks.fetchToken
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        enabled: true,
        wsUrl: 'wss://rt.example.test/ws',
        token: 'tok-retry',
        expiresAt: '2026-12-13T18:00:00Z',
      });

    const { result, unmount } = setup();
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.connected).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(FakeWebSocket.instances).toHaveLength(1);
    act(() => FakeWebSocket.instances[0].triggerOpen());
    expect(result.current.connected).toBe(true);

    unmount();
    expect(FakeWebSocket.instances[0].closed).toBe(true);
  });
});
