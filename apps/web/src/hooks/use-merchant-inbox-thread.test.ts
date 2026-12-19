// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantInboxConversation } from '@/schemas/merchant-inbox';

const api = vi.hoisted(() => ({
  fetchMerchantInboxThread: vi.fn(),
  sendMerchantInboxReply: vi.fn(),
}));
const realtimeApi = vi.hoisted(() => ({
  markMerchantInboxRead: vi.fn(),
}));
vi.mock('@/lib/merchant-inbox-api', () => api);
vi.mock('@/lib/merchant-inbox-realtime-api', () => realtimeApi);

import { conversation, message } from './use-merchant-inbox.test-support';
import {
  INBOX_THREAD_POLL_MS,
  useMerchantInboxThread,
} from './use-merchant-inbox-thread';

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => vi.useRealTimers());

describe('useMerchantInboxThread', () => {
  it('retries marking the conversation read on a later refresh after a transient failure', async () => {
    vi.useFakeTimers();
    const convs: MerchantInboxConversation[] = [
      { ...conversation(7), status: 'open', unreadCount: 2 },
    ];
    const conversationsRef = { current: convs };
    const setConversations = vi.fn();
    const reloadThreadRef = { current: null as (() => void) | null };

    api.fetchMerchantInboxThread.mockResolvedValue({
      ok: true,
      conversation: { ...conversation(7), unreadCount: 2 },
      messages: [message(10)],
      ownershipToken: 'proof-7',
    });
    realtimeApi.markMerchantInboxRead
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    renderHook(() =>
      useMerchantInboxThread({
        selectedId: 7,
        realtimeConnected: false,
        conversationsRef,
        setConversations,
        reloadThreadRef,
      })
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(realtimeApi.markMerchantInboxRead).toHaveBeenCalledTimes(1);

    // Next refresh retries because the first mark-read returned false.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(INBOX_THREAD_POLL_MS);
    });
    expect(realtimeApi.markMerchantInboxRead).toHaveBeenCalledTimes(2);

    // Once mark-read succeeded, subsequent refreshes do not re-POST.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(INBOX_THREAD_POLL_MS);
    });
    expect(realtimeApi.markMerchantInboxRead).toHaveBeenCalledTimes(2);
  });

  it('excludes locally sent replies from window continuity so a burst gap resets cursor', async () => {
    vi.useFakeTimers();
    const conversationsRef = {
      current: [
        { ...conversation(7), status: 'open' },
      ] satisfies MerchantInboxConversation[],
    };
    const setConversations = vi.fn();
    const reloadThreadRef = { current: null as (() => void) | null };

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
        messages: [message(121), message(140, 'store')],
        hasOlder: true,
        nextBefore: 121,
      })
      .mockResolvedValueOnce({
        ok: true,
        conversation: conversation(7),
        messages: [message(101)],
        hasOlder: true,
        nextBefore: 101,
      });
    api.sendMerchantInboxReply.mockResolvedValueOnce({
      ok: true,
      message: message(140, 'store'),
    });

    const { result } = renderHook(() =>
      useMerchantInboxThread({
        selectedId: 7,
        realtimeConnected: false,
        conversationsRef,
        setConversations,
        reloadThreadRef,
      })
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // Locally send reply ID 140 before the burst (101..120) was fetched.
    await act(async () => {
      await result.current.sendReply('Hello');
    });
    expect(result.current.messages.map((m) => m.id)).toEqual([81, 82, 140]);

    // Refresh returns [121, 140]: 140 must not fool continuity against [81, 82].
    await act(async () => {
      await vi.advanceTimersByTimeAsync(INBOX_THREAD_POLL_MS);
    });
    expect(result.current.messages.map((m) => m.id)).toEqual([121, 140]);

    await act(async () => {
      await result.current.loadEarlierMessages();
    });
    expect(api.fetchMerchantInboxThread).toHaveBeenLastCalledWith(7, {
      before: 121,
    });
    expect(result.current.messages.map((m) => m.id)).toEqual([101, 121, 140]);
  });

  it('marks newly arrived unread messages read while an initially read thread stays open', async () => {
    vi.useFakeTimers();
    const conversationsRef = {
      current: [
        { ...conversation(7), status: 'open', unreadCount: 0 },
      ] satisfies MerchantInboxConversation[],
    };
    const setConversations = vi.fn();
    const reloadThreadRef = { current: null as (() => void) | null };

    api.fetchMerchantInboxThread
      .mockResolvedValueOnce({
        ok: true,
        conversation: { ...conversation(7), status: 'open', unreadCount: 0 },
        messages: [message(10)],
        ownershipToken: 'proof-7',
      })
      .mockResolvedValueOnce({
        ok: true,
        conversation: { ...conversation(7), status: 'open', unreadCount: 1 },
        messages: [message(10), message(11)],
        ownershipToken: 'proof-7',
      });
    realtimeApi.markMerchantInboxRead.mockResolvedValue(true);

    renderHook(() =>
      useMerchantInboxThread({
        selectedId: 7,
        realtimeConnected: false,
        conversationsRef,
        setConversations,
        reloadThreadRef,
      })
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(realtimeApi.markMerchantInboxRead).not.toHaveBeenCalled();

    // New customer message arrives while thread stays open -> must clear & POST /read!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(INBOX_THREAD_POLL_MS);
    });
    expect(realtimeApi.markMerchantInboxRead).toHaveBeenCalledTimes(1);
    expect(realtimeApi.markMerchantInboxRead).toHaveBeenCalledWith(
      7,
      'proof-7'
    );
  });

  it('keeps realtime-refreshed unread messages unread while tab is hidden and marks read when visible again', async () => {
    vi.useFakeTimers();
    const conversationsRef = {
      current: [
        { ...conversation(7), status: 'open', unreadCount: 0 },
      ] satisfies MerchantInboxConversation[],
    };
    const setConversations = vi.fn();
    const reloadThreadRef = { current: null as (() => void) | null };

    api.fetchMerchantInboxThread
      .mockResolvedValueOnce({
        ok: true,
        conversation: { ...conversation(7), status: 'open', unreadCount: 0 },
        messages: [message(10)],
        ownershipToken: 'proof-7',
      })
      .mockResolvedValue({
        ok: true,
        conversation: { ...conversation(7), status: 'open', unreadCount: 1 },
        messages: [message(10), message(11)],
        ownershipToken: 'proof-7',
      });
    realtimeApi.markMerchantInboxRead.mockResolvedValue(true);

    renderHook(() =>
      useMerchantInboxThread({
        selectedId: 7,
        realtimeConnected: true,
        conversationsRef,
        setConversations,
        reloadThreadRef,
      })
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(realtimeApi.markMerchantInboxRead).not.toHaveBeenCalled();

    const hiddenSpy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    try {
      await act(async () => {
        reloadThreadRef.current?.();
        await Promise.resolve();
      });
      expect(setConversations).not.toHaveBeenCalled();
      expect(realtimeApi.markMerchantInboxRead).not.toHaveBeenCalled();

      hiddenSpy.mockReturnValue(false);
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        await Promise.resolve();
      });
      expect(setConversations).toHaveBeenCalledTimes(1);
      expect(realtimeApi.markMerchantInboxRead).toHaveBeenCalledWith(
        7,
        'proof-7'
      );
    } finally {
      hiddenSpy.mockRestore();
    }
  });
});

it('waits for the customer receipt on an earlier page', async () => {
  const id = 4000000000001;
  const row = { ...conversation(id), status: 'open' as const, unreadCount: 1 };
  const args = {
    selectedId: id,
    realtimeConnected: false,
    conversationsRef: { current: [row] },
    setConversations: vi.fn(),
    reloadThreadRef: { current: null },
  };
  const resultPage = {
    ok: true,
    conversation: row,
    messages: [message(10)],
    hasOlder: true,
    nextBefore: 10,
  };
  api.fetchMerchantInboxThread
    .mockReset()
    .mockResolvedValueOnce(resultPage)
    .mockResolvedValueOnce({
      ...resultPage,
      messages: [message(9)],
      ownershipToken: 'direct:4000000000001:9',
    })
    .mockResolvedValue(resultPage);
  realtimeApi.markMerchantInboxRead.mockResolvedValue(true);
  const { result } = renderHook(() => useMerchantInboxThread(args));
  await act(async () => {
    await Promise.resolve();
  });
  expect(realtimeApi.markMerchantInboxRead).not.toHaveBeenCalled();
  await act(async () => {
    await result.current.loadEarlierMessages();
  });
  expect(realtimeApi.markMerchantInboxRead).toHaveBeenCalledWith(
    id,
    'direct:4000000000001:9'
  );
});
