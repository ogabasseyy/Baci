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

import {
  INBOX_LIST_POLL_MS,
  INBOX_THREAD_POLL_MS,
  useMerchantInbox,
} from './use-merchant-inbox';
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
  realtimeApi.markMerchantInboxRead.mockResolvedValue(undefined);
});

afterEach(() => vi.useRealTimers());

describe('useMerchantInbox list and thread polling', () => {
  it('loads conversations, then a selected thread', async () => {
    const { result } = renderHook(() => useMerchantInbox());
    expect(result.current.listState).toBe('loading');
    await waitFor(() => expect(result.current.listState).toBe('ready'));
    expect(result.current.conversations).toHaveLength(2);
    expect(result.current.hasMoreConversations).toBe(false);
    expect(result.current.threadState).toBe('idle');

    act(() => result.current.selectConversation(7));
    await waitFor(() => expect(result.current.threadState).toBe('ready'));
    expect(api.fetchMerchantInboxThread).toHaveBeenCalledWith(7);
    expect(result.current.messages).toEqual([message(30)]);
    expect(result.current.selectedConversation?.customerName).toBe(
      'Customer 7'
    );
  });

  it.each([
    ['inbox_unavailable', 'not_set_up'],
    ['forbidden', 'forbidden'],
    ['unauthorized', 'signed_out'],
    ['not_found', 'not_set_up'],
    ['temporarily_unavailable', 'unavailable'],
  ])('shows %s as %s on first load', async (code, state) => {
    api.fetchMerchantInboxConversations.mockResolvedValue({ ok: false, code });
    const { result } = renderHook(() => useMerchantInbox());
    await waitFor(() => expect(result.current.listState).toBe(state));
  });

  it('polls and keeps the list through a transient failure', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useMerchantInbox());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.listState).toBe('ready');

    api.fetchMerchantInboxConversations.mockResolvedValue({
      ok: false,
      code: 'temporarily_unavailable',
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(INBOX_LIST_POLL_MS);
    });
    expect(api.fetchMerchantInboxConversations).toHaveBeenCalledTimes(2);
    expect(result.current.listState).toBe('ready');
    expect(result.current.conversations).toHaveLength(2);
  });

  it('polls the open thread for new messages', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useMerchantInbox());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => result.current.selectConversation(7));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    api.fetchMerchantInboxThread.mockResolvedValue({
      ok: true,
      messages: [message(30), message(32)],
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(INBOX_THREAD_POLL_MS);
    });
    expect(result.current.messages.map((m) => m.id)).toEqual([30, 32]);
  });

  it('ignores a slow thread response after switching conversations', async () => {
    let releaseFirst: (value: unknown) => void = () => undefined;
    api.fetchMerchantInboxThread.mockImplementation((id: number) =>
      id === 7
        ? new Promise((resolve) => {
            releaseFirst = resolve;
          })
        : Promise.resolve({ ok: true, messages: [message(80)] })
    );
    const { result } = renderHook(() => useMerchantInbox());
    await waitFor(() => expect(result.current.listState).toBe('ready'));

    act(() => result.current.selectConversation(7));
    act(() => result.current.selectConversation(8));
    await waitFor(() => expect(result.current.threadState).toBe('ready'));
    await act(async () => {
      releaseFirst({ ok: true, messages: [message(30)] });
    });
    expect(result.current.messages).toEqual([message(80)]);
  });

  it('refreshes at once when the tab becomes visible again', async () => {
    const { result } = renderHook(() => useMerchantInbox());
    await waitFor(() => expect(result.current.listState).toBe('ready'));
    act(() => result.current.selectConversation(7));
    await waitFor(() => expect(result.current.threadState).toBe('ready'));
    const lists = api.fetchMerchantInboxConversations.mock.calls.length;
    const threads = api.fetchMerchantInboxThread.mock.calls.length;

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(api.fetchMerchantInboxConversations).toHaveBeenCalledTimes(
      lists + 1
    );
    expect(api.fetchMerchantInboxThread).toHaveBeenCalledTimes(threads + 1);
  });

  it('applies a thread response that is slower than the poll interval', async () => {
    vi.useFakeTimers();
    const slow = INBOX_THREAD_POLL_MS * 2 + 500;
    let calls = 0;
    api.fetchMerchantInboxThread.mockImplementation(() => {
      calls += 1;
      const batch = calls === 1 ? [message(30)] : [message(30), message(40)];
      return new Promise((resolve) => {
        setTimeout(() => resolve({ ok: true, messages: batch }), slow);
      });
    });
    const { result } = renderHook(() => useMerchantInbox());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => result.current.selectConversation(7));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.threadState).toBe('loading');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(slow);
    });
    expect(result.current.threadState).toBe('ready');
    expect(result.current.messages.map((m) => m.id)).toEqual([30]);
    // Ticks that fired while the first request ran were skipped, not stacked.
    expect(api.fetchMerchantInboxThread).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(INBOX_THREAD_POLL_MS + slow);
    });
    expect(result.current.messages.map((m) => m.id)).toEqual([30, 40]);
  });

  it('applies a list response that is slower than the poll interval', async () => {
    vi.useFakeTimers();
    const slow = INBOX_LIST_POLL_MS * 2 + 500;
    api.fetchMerchantInboxConversations.mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(
            () =>
              resolve({
                ok: true,
                conversations: [conversation(7)],
                hasMore: false,
              }),
            slow
          );
        })
    );
    const { result } = renderHook(() => useMerchantInbox());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(slow);
    });
    expect(result.current.listState).toBe('ready');
    expect(api.fetchMerchantInboxConversations).toHaveBeenCalledTimes(1);
  });
});
it('retries a partial older page and updates its closed direct thread from the server', async () => {
  const id = 4000000000009;
  const direct = conversation(id);
  api.fetchMerchantInboxConversations
    .mockResolvedValueOnce({
      ok: true,
      conversations: [conversation(7)],
      hasMore: true,
    })
    .mockResolvedValueOnce({
      ok: true,
      conversations: [direct],
      partial: 'chatwoot',
      hasMore: false,
    })
    .mockResolvedValueOnce({
      ok: true,
      conversations: [direct, conversation(8)],
      hasMore: false,
    });
  const { result } = renderHook(() => useMerchantInbox());
  await waitFor(() => expect(result.current.listState).toBe('ready'));
  await act(async () => result.current.loadMore());
  expect(result.current.hasMoreConversations).toBe(true);
  await act(async () => result.current.loadMore());
  expect(api.fetchMerchantInboxConversations).toHaveBeenLastCalledWith(2);
  expect(result.current.conversations).toHaveLength(3);
  api.fetchMerchantInboxThread.mockResolvedValue({
    ok: true,
    conversation: { ...direct, status: 'resolved' },
    messages: [],
  });
  act(() => result.current.selectConversation(id));
  await waitFor(() =>
    expect(result.current.selectedConversation?.status).toBe('resolved')
  );
});

it('advances the healthy source while remembering missing pages', async () => {
  const page = (id: number, hasMore: boolean, partial?: string) => ({
    ok: true,
    conversations: [conversation(id)],
    hasMore,
    partial,
  });
  api.fetchMerchantInboxConversations
    .mockResolvedValueOnce(page(11, true, 'chatwoot'))
    .mockResolvedValueOnce(page(12, true, 'chatwoot'))
    .mockResolvedValueOnce(page(13, false, 'chatwoot'))
    .mockResolvedValueOnce(page(14, false));
  const { result } = renderHook(() => useMerchantInbox());
  await waitFor(() => expect(result.current.listState).toBe('ready'));
  await act(async () => result.current.loadMore());
  await act(async () => result.current.loadMore());
  expect(api.fetchMerchantInboxConversations).toHaveBeenLastCalledWith(3);
  await act(async () => result.current.loadMore());
  expect(api.fetchMerchantInboxConversations).toHaveBeenLastCalledWith(2);
  expect(result.current.partial).toBe(true);
});
it('keeps a resolved selected direct chat when a new row displaces it', async () => {
  const id = 4000000000009;
  api.fetchMerchantInboxConversations.mockResolvedValueOnce({
    ok: true,
    conversations: [conversation(id)],
    hasMore: true,
  });
  const { result } = renderHook(() => useMerchantInbox());
  await waitFor(() => expect(result.current.listState).toBe('ready'));
  act(() => result.current.selectConversation(id));
  await act(async () => result.current.markDone(id));
  expect(result.current.selectedConversation?.status).toBe('resolved');
});

it('refreshes older loaded handovers when another admin ends support', async () => {
  vi.useFakeTimers();
  const older = conversation(4000000000099);
  const first = { ok: true, conversations: [conversation(7)], hasMore: true };
  const second = { ok: true, conversations: [older], hasMore: false };
  api.fetchMerchantInboxConversations
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second)
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce({
      ...second,
      conversations: [{ ...older, status: 'resolved' }],
    });
  const { result } = renderHook(() => useMerchantInbox());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => result.current.loadMore());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(INBOX_LIST_POLL_MS);
  });
  expect(
    result.current.conversations.find((row) => row.id === older.id)?.status
  ).toBe('resolved');
});

it('drops displaced rows outside the refreshed window', async () => {
  vi.useFakeTimers();
  const page = (id: number) => ({
    ok: true,
    conversations: [conversation(4000000000000 + id)],
    hasMore: true,
  });
  api.fetchMerchantInboxConversations
    .mockResolvedValueOnce(page(2))
    .mockResolvedValueOnce(page(1))
    .mockResolvedValueOnce(page(3))
    .mockResolvedValueOnce(page(2));
  const { result } = renderHook(() => useMerchantInbox());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => result.current.loadMore());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(INBOX_LIST_POLL_MS);
  });
  expect(result.current.conversations.map((row) => row.id).sort()).toEqual([
    4000000000002, 4000000000003,
  ]);
});

it('keeps the warning when only the older page refresh succeeds', async () => {
  vi.useFakeTimers();
  const first = { ok: true, conversations: [conversation(7)], hasMore: true };
  const second = { ok: true, conversations: [conversation(8)], hasMore: false };
  api.fetchMerchantInboxConversations
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second)
    .mockResolvedValueOnce({ ok: false, code: 'temporarily_unavailable' })
    .mockResolvedValueOnce(second);
  const { result } = renderHook(() => useMerchantInbox());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => result.current.loadMore());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(INBOX_LIST_POLL_MS);
  });
  expect(result.current.partial).toBe(true);
});

it('refreshes the last reply on resolved rows', async () => {
  vi.useFakeTimers();
  const row = { ...conversation(4000000000099), status: 'resolved' };
  api.fetchMerchantInboxConversations
    .mockReset()
    .mockResolvedValueOnce({ ok: true, conversations: [row], hasMore: false })
    .mockResolvedValue({
      ok: true,
      conversations: [{ ...row, lastMessage: message(777) }],
      hasMore: false,
    });
  const { result } = renderHook(() => useMerchantInbox());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(INBOX_LIST_POLL_MS);
  });
  expect(result.current.conversations[0].lastMessage?.id).toBe(777);
});
