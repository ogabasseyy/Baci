import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxMessage, InboxThreadPage } from '@/schemas/merchant-inbox';

const mocks = vi.hoisted(() => ({
  merchant: vi.fn(),
  fetchThread: vi.fn(),
  markRead: vi.fn(),
  realtime: vi.fn(),
}));

vi.mock('@/hooks/useMerchant', () => ({ useMerchant: () => mocks.merchant() }));
vi.mock('@/hooks/useInboxRealtime', () => ({
  useInboxRealtime: (opts: unknown) => mocks.realtime(opts),
}));
vi.mock('@/lib/merchant-inbox-api', () => ({
  fetchInboxThread: mocks.fetchThread,
}));
vi.mock('@/lib/merchant-inbox-extra-api', () => ({
  markInboxConversationRead: mocks.markRead,
}));

import { useInboxThread } from './useInboxThread';

function msg(
  id: number,
  sender: InboxMessage['sender'] = 'customer'
): InboxMessage {
  return {
    id,
    sender,
    kind: 'text',
    text: `Message ${id}`,
    createdAt: new Date(1_794_720_000_000 + id * 1_000).toISOString(),
  };
}

function page(
  ids: number[],
  overrides: Partial<InboxThreadPage> = {}
): InboxThreadPage {
  return {
    conversation: {
      id: 7,
      status: 'open',
      unreadCount: 0,
      customerName: 'Dry Cherry',
      lastActivityAt: '2026-12-13T12:00:00Z',
      lastMessage: null,
    },
    messages: ids.map((id) => msg(id)),
    hasOlder: false,
    nextBefore: null,
    ownershipToken: 'proof-1',
    ...overrides,
  };
}

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useInboxThread(7), { wrapper });
  return { ...hook, client };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.merchant.mockReturnValue({ merchant: { id: 'm1' } });
  mocks.realtime.mockReturnValue({ connected: false });
  mocks.markRead.mockResolvedValue(undefined);
});

describe('useInboxThread', () => {
  it('preserves boundary messages between refreshed page 0 and older pages', async () => {
    mocks.fetchThread
      // Initial page 0: IDs 81..85 (hasOlder -> before=81)
      .mockResolvedValueOnce(
        page([81, 82, 83, 84, 85], { hasOlder: true, nextBefore: 81 })
      )
      // Older page 1: IDs 76..80
      .mockResolvedValueOnce(
        page([76, 77, 78, 79, 80], { hasOlder: false, nextBefore: null })
      )
      // Refresh page 0 after new messages arrive: window shifts to IDs 83..87
      .mockResolvedValueOnce(
        page([83, 84, 85, 86, 87], { hasOlder: true, nextBefore: 83 })
      );

    const { result } = setup();
    await waitFor(() => expect(result.current.messages).toHaveLength(5));

    await act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.messages).toHaveLength(10));

    let refreshed: InboxMessage[] = [];
    await act(async () => {
      refreshed = await result.current.refreshLatestPage();
    });
    // IDs 81 and 82 must NOT be dropped when page 0 slides forward to 83..87!
    expect(refreshed.map((m) => m.id).sort((a, b) => a - b)).toEqual([
      76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87,
    ]);
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual([
        76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87,
      ])
    );
  });

  it('resets to the fresh page when a large burst leaves no overlap with page 0', async () => {
    mocks.fetchThread
      .mockResolvedValueOnce(
        page([10, 11, 12], { hasOlder: true, nextBefore: 10 })
      )
      .mockResolvedValueOnce(
        page([50, 51, 52], { hasOlder: true, nextBefore: 50 })
      );

    const { result } = setup();
    await waitFor(() => expect(result.current.messages).toHaveLength(3));

    await act(async () => {
      await result.current.refreshLatestPage();
    });
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual([50, 51, 52])
    );
    expect(result.current.hasNextPage).toBe(true);
  });

  it('ignores locally appended replies when checking window continuity across a burst', async () => {
    mocks.fetchThread
      .mockResolvedValueOnce(
        page([81, 82, 83], { hasOlder: true, nextBefore: 81 })
      )
      .mockResolvedValueOnce(
        page([121, 122, 140], { hasOlder: true, nextBefore: 121 })
      );

    const { result, client } = setup();
    await waitFor(() => expect(result.current.messages).toHaveLength(3));

    // Simulate useInboxReply.appendToThread appending accepted reply ID 140
    // before the burst (101..120) was ever fetched.
    client.setQueryData(
      ['inbox-thread', 'm1', 7],
      (
        data:
          | { pages: InboxThreadPage[]; pageParams: (number | undefined)[] }
          | undefined
      ) => {
        if (!data) return data;
        const [first, ...rest] = data.pages;
        return {
          ...data,
          pages: [
            { ...first, messages: [...first.messages, msg(140, 'store')] },
            ...rest,
          ],
        };
      }
    );

    await act(async () => {
      await result.current.refreshLatestPage();
    });
    // Must reset to 121..140 with nextBefore=121 so 101..120 are recoverable!
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual([121, 122, 140])
    );
    const cached = client.getQueryData<{ pages: InboxThreadPage[] }>([
      'inbox-thread',
      'm1',
      7,
    ]);
    expect(cached?.pages[0]?.nextBefore).toBe(121);
  });

  it('marks an unread conversation as read once and passes ownershipToken', async () => {
    mocks.fetchThread.mockResolvedValueOnce(
      page([10], {
        conversation: {
          id: 7,
          status: 'open',
          unreadCount: 2,
          customerName: 'Dry Cherry',
          lastActivityAt: '2026-12-13T12:00:00Z',
          lastMessage: null,
        },
        ownershipToken: 'proof-unread',
      })
    );

    setup();
    await waitFor(() =>
      expect(mocks.markRead).toHaveBeenCalledWith(7, 'proof-unread')
    );
    expect(mocks.markRead).toHaveBeenCalledTimes(1);
  });

  it('retries marking the conversation read on a subsequent refresh after a transient failure', async () => {
    const unreadPage = page([10], {
      conversation: {
        id: 7,
        status: 'open',
        unreadCount: 2,
        customerName: 'Dry Cherry',
        lastActivityAt: '2026-12-13T12:00:00Z',
        lastMessage: null,
      },
      ownershipToken: 'proof-retry',
    });
    mocks.fetchThread.mockResolvedValue(unreadPage);
    mocks.markRead
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(undefined);

    const { result } = setup();
    await waitFor(() => expect(mocks.markRead).toHaveBeenCalledTimes(1));

    // A later refresh with the exact same unchanged conversation must retry!
    await act(async () => {
      await result.current.refreshLatestPage();
    });
    await waitFor(() => expect(mocks.markRead).toHaveBeenCalledTimes(2));

    // Once succeeded, further refreshes do not call markRead again.
    await act(async () => {
      await result.current.refreshLatestPage();
    });
    expect(mocks.markRead).toHaveBeenCalledTimes(2);
  });

  it('restores the fetched-window baseline when reopening a cached thread within staleTime', async () => {
    mocks.fetchThread
      .mockResolvedValueOnce(
        page([81, 82, 83], { hasOlder: true, nextBefore: 81 })
      )
      .mockResolvedValueOnce(
        page([121, 122, 123], { hasOlder: true, nextBefore: 121 })
      );

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    // Initial mount fetches [81..83] and caches it for 5s staleTime.
    const firstMount = renderHook(() => useInboxThread(7), { wrapper });
    await waitFor(() =>
      expect(firstMount.result.current.messages).toHaveLength(3)
    );
    firstMount.unmount();

    // Reopen within staleTime: useInfiniteQuery reuses cache without calling fetchThread.
    const reopened = renderHook(() => useInboxThread(7), { wrapper });
    expect(reopened.result.current.messages.map((m) => m.id)).toEqual([
      81, 82, 83,
    ]);
    expect(mocks.fetchThread).toHaveBeenCalledTimes(1);

    // Burst refresh [121..123] must detect the gap using the persisted baseline and reset!
    await act(async () => {
      await reopened.result.current.refreshLatestPage();
    });
    await waitFor(() =>
      expect(reopened.result.current.messages.map((m) => m.id)).toEqual([
        121, 122, 123,
      ])
    );
    const cached = client.getQueryData<{ pages: InboxThreadPage[] }>([
      'inbox-thread',
      'm1',
      7,
    ]);
    expect(cached?.pages[0]?.nextBefore).toBe(121);
  });
});
