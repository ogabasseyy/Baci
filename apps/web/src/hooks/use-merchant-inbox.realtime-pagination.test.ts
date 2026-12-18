// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  fetchMerchantInboxConversations: vi.fn(),
  fetchMerchantInboxThread: vi.fn(),
  sendMerchantInboxReply: vi.fn(),
}));
const realtimeApi = vi.hoisted(() => ({
  fetchMerchantInboxRealtimeToken: vi.fn(),
  markMerchantInboxRead: vi.fn(),
}));
vi.mock('@/lib/merchant-inbox-api', () => api);
vi.mock('@/lib/merchant-inbox-realtime-api', () => realtimeApi);

import { INBOX_THREAD_POLL_MS, useMerchantInbox } from './use-merchant-inbox';
import {
  conversation,
  message,
  resetInboxApi,
} from './use-merchant-inbox.test-support';

beforeEach(() => {
  vi.clearAllMocks();
  resetInboxApi(api);
  realtimeApi.fetchMerchantInboxRealtimeToken.mockResolvedValue({
    enabled: false,
  });
  realtimeApi.markMerchantInboxRead.mockResolvedValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useMerchantInbox read-state, pagination, and realtime transitions', () => {
  it('clears local unreadCount and marks an unread conversation read once', async () => {
    api.fetchMerchantInboxConversations.mockResolvedValue({
      ok: true,
      conversations: [{ ...conversation(7), unreadCount: 3 }, conversation(8)],
      hasMore: false,
    });
    api.fetchMerchantInboxThread.mockResolvedValue({
      ok: true,
      conversation: { ...conversation(7), unreadCount: 3 },
      messages: [message(30)],
      ownershipToken: 'proof-7',
    });

    const { result } = renderHook(() => useMerchantInbox());
    await waitFor(() => expect(result.current.listState).toBe('ready'));

    act(() => result.current.selectConversation(7));
    await waitFor(() => expect(result.current.threadState).toBe('ready'));

    act(() => result.current.selectConversation(7));
    expect(result.current.receipt).toBe('proof-7');
    expect(result.current.selectedConversation?.unreadCount).toBe(0);
    expect(realtimeApi.markMerchantInboxRead).toHaveBeenCalledTimes(1);
    expect(realtimeApi.markMerchantInboxRead).toHaveBeenCalledWith(
      7,
      'proof-7'
    );
  });

  it('resets retained history and pagination cursor when a refresh has a non-overlapping gap', async () => {
    vi.useFakeTimers();
    api.fetchMerchantInboxThread
      .mockResolvedValueOnce({
        ok: true,
        conversation: conversation(7),
        messages: [message(81), message(82)],
        hasOlder: true,
        nextBefore: 81,
      })
      .mockResolvedValueOnce({
        ok: true,
        conversation: conversation(7),
        messages: [message(121), message(122)],
        hasOlder: true,
        nextBefore: 121,
      })
      .mockResolvedValueOnce({
        ok: true,
        conversation: conversation(7),
        messages: [message(101), message(102)],
        hasOlder: true,
        nextBefore: 101,
      });

    const { result } = renderHook(() => useMerchantInbox());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => result.current.selectConversation(7));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.messages.map((m) => m.id)).toEqual([81, 82]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(INBOX_THREAD_POLL_MS);
    });
    expect(result.current.messages.map((m) => m.id)).toEqual([121, 122]);
    expect(result.current.hasOlderMessages).toBe(true);

    await act(async () => {
      await result.current.loadEarlierMessages();
    });
    expect(api.fetchMerchantInboxThread).toHaveBeenLastCalledWith(7, {
      before: 121,
    });
    expect(result.current.messages.map((m) => m.id)).toEqual([
      101, 102, 121, 122,
    ]);
  });

  it('preserves loaded thread history when realtime connectivity changes', async () => {
    class FakeWs {
      static OPEN = 1;
      static instances: FakeWs[] = [];
      readyState = 0;
      listeners = new Map<string, Array<(e?: unknown) => void>>();
      constructor() {
        FakeWs.instances.push(this);
      }
      addEventListener(type: string, cb: (e?: unknown) => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(cb);
        this.listeners.set(type, list);
      }
      emit(type: string) {
        for (const cb of this.listeners.get(type) ?? []) cb({});
      }
      send() {}
      close() {
        this.readyState = 3;
        this.emit('close');
      }
    }
    vi.stubGlobal('WebSocket', FakeWs);
    realtimeApi.fetchMerchantInboxRealtimeToken.mockResolvedValue({
      enabled: true,
      wsUrl: 'wss://rt.example.test/ws',
      token: 'tok',
      expiresAt: '2026-12-13T18:00:00Z',
    });
    api.fetchMerchantInboxThread
      .mockResolvedValueOnce({
        ok: true,
        conversation: conversation(7),
        messages: [message(81), message(82)],
        hasOlder: true,
        nextBefore: 81,
      })
      .mockResolvedValueOnce({
        ok: true,
        conversation: conversation(7),
        messages: [message(79), message(80)],
        hasOlder: false,
        nextBefore: null,
      });

    const { result, unmount } = renderHook(() => useMerchantInbox());
    await waitFor(() => expect(result.current.listState).toBe('ready'));
    act(() => result.current.selectConversation(7));
    await waitFor(() => expect(result.current.threadState).toBe('ready'));
    await act(() => result.current.loadEarlierMessages());
    expect(result.current.messages.map((m) => m.id)).toEqual([79, 80, 81, 82]);

    await waitFor(() => expect(FakeWs.instances.length).toBeGreaterThan(0));
    const ws = FakeWs.instances[0];
    act(() => {
      ws.readyState = FakeWs.OPEN;
      ws.emit('open');
    });
    expect(result.current.threadState).toBe('ready');
    expect(result.current.messages.map((m) => m.id)).toEqual([79, 80, 81, 82]);

    act(() => ws.close());
    expect(result.current.threadState).toBe('ready');
    expect(result.current.messages.map((m) => m.id)).toEqual([79, 80, 81, 82]);
    unmount();
  });
});
