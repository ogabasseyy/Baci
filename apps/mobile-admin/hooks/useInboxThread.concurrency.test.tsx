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

function msg(id: number): InboxMessage {
  return {
    id,
    sender: 'customer',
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
    messages: ids.map(msg),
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

describe('useInboxThread concurrency & pagination coordination', () => {
  it('cancels in-flight pre-burst pagination so stale older pages cannot overwrite a burst reset', async () => {
    let resolveOlderPage: (p: InboxThreadPage) => void = () => {};
    mocks.fetchThread
      .mockResolvedValueOnce(
        page([81, 82, 83], { hasOlder: true, nextBefore: 81 })
      )
      .mockImplementationOnce(
        () =>
          new Promise<InboxThreadPage>((resolve) => {
            resolveOlderPage = resolve;
          })
      )
      .mockResolvedValueOnce(
        page([121, 122, 123], { hasOlder: true, nextBefore: 121 })
      );

    const { result, client } = setup();
    await waitFor(() => expect(result.current.messages).toHaveLength(3));

    let nextPagePromise: Promise<unknown> = Promise.resolve();
    act(() => {
      nextPagePromise = result.current.fetchNextPage();
    });
    await waitFor(() => expect(mocks.fetchThread).toHaveBeenCalledTimes(2));

    await act(async () => {
      await result.current.refreshLatestPage();
    });
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual([121, 122, 123])
    );

    await act(async () => {
      resolveOlderPage(page([76, 77], { hasOlder: false, nextBefore: null }));
      await nextPagePromise.catch(() => undefined);
    });
    expect(result.current.messages.map((m) => m.id)).toEqual([121, 122, 123]);
    const cached = client.getQueryData<{ pages: InboxThreadPage[] }>([
      'inbox-thread',
      'm1',
      7,
    ]);
    expect(cached?.pages).toHaveLength(1);
    expect(cached?.pages[0]?.nextBefore).toBe(121);
  });

  it('waits for in-flight pagination before merging a continuous refresh', async () => {
    let resolveOlderPage: (p: InboxThreadPage) => void = () => {};
    mocks.fetchThread
      .mockResolvedValueOnce(
        page([81, 82, 83], { hasOlder: true, nextBefore: 81 })
      )
      .mockImplementationOnce(
        () =>
          new Promise<InboxThreadPage>((resolve) => {
            resolveOlderPage = resolve;
          })
      )
      .mockResolvedValueOnce(
        page([82, 83, 84], { hasOlder: true, nextBefore: 82 })
      );

    const { result } = setup();
    await waitFor(() => expect(result.current.messages).toHaveLength(3));

    let nextPagePromise: Promise<unknown> = Promise.resolve();
    act(() => {
      nextPagePromise = result.current.fetchNextPage();
    });
    await waitFor(() => expect(mocks.fetchThread).toHaveBeenCalledTimes(2));

    let refreshPromise: Promise<InboxMessage[]> = Promise.resolve([]);
    act(() => {
      refreshPromise = result.current.refreshLatestPage();
    });

    await act(async () => {
      resolveOlderPage(page([76, 77], { hasOlder: false, nextBefore: null }));
      await Promise.all([nextPagePromise, refreshPromise]);
    });
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual([
        76, 77, 81, 82, 83, 84,
      ])
    );
  });

  it('shares and awaits an active refresh and performs a fresh read when forceFresh is set', async () => {
    mocks.fetchThread.mockResolvedValueOnce(page([1, 2]));
    const { result } = setup();
    await waitFor(() => expect(result.current.messages).toHaveLength(2));

    let resolveInFlight: (p: InboxThreadPage) => void = () => {};
    mocks.fetchThread
      .mockImplementationOnce(
        () =>
          new Promise<InboxThreadPage>((resolve) => {
            resolveInFlight = resolve;
          })
      )
      .mockResolvedValueOnce(page([1, 2, 3, 4]));

    let pollPromise: Promise<InboxMessage[]> = Promise.resolve([]);
    let retryPromise: Promise<InboxMessage[]> = Promise.resolve([]);
    act(() => {
      pollPromise = result.current.refreshLatestPage();
      retryPromise = result.current.refreshLatestPage({ forceFresh: true });
    });

    let retrySettled = false;
    void retryPromise.then(() => {
      retrySettled = true;
    });
    await Promise.resolve();
    expect(retrySettled).toBe(false);

    await act(async () => {
      resolveInFlight(page([1, 2, 3]));
      const [pollMessages, retryMessages] = await Promise.all([
        pollPromise,
        retryPromise,
      ]);
      expect(pollMessages.map((m) => m.id)).toEqual([1, 2, 3]);
      expect(retryMessages.map((m) => m.id)).toEqual([1, 2, 3, 4]);
    });
  });

  it('does not advance the continuity baseline when a multi-page refetch fails on an older page', async () => {
    mocks.fetchThread
      .mockResolvedValueOnce(page([81, 82], { hasOlder: true, nextBefore: 81 }))
      .mockResolvedValueOnce(
        page([76, 77], { hasOlder: false, nextBefore: null })
      )
      // Multi-page refetch: page 0 returns burst [121, 122], page 1 fails!
      .mockResolvedValueOnce(
        page([121, 122], { hasOlder: true, nextBefore: 121 })
      )
      .mockRejectedValueOnce(new Error('page 1 failed'))
      // Subsequent refreshLatestPage returns [121, 122] -> must reset, not merge into [81, 82]!
      .mockResolvedValueOnce(
        page([121, 122], { hasOlder: true, nextBefore: 121 })
      );

    const { result, client } = setup();
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    await act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.messages).toHaveLength(4));

    await act(async () => {
      await result.current.refetch();
    });
    // Cache still holds old pages because refetch failed on page 1.
    expect(result.current.messages.map((m) => m.id)).toEqual([76, 77, 81, 82]);

    await act(async () => {
      await result.current.refreshLatestPage();
    });
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual([121, 122])
    );
    const cached = client.getQueryData<{ pages: InboxThreadPage[] }>([
      'inbox-thread',
      'm1',
      7,
    ]);
    expect(cached?.pages).toHaveLength(1);
    expect(cached?.pages[0]?.nextBefore).toBe(121);
  });

  it('preserves the updated serverWindow baseline across TanStack Query structural sharing on refetch', async () => {
    mocks.fetchThread
      .mockResolvedValueOnce(page([81, 82], { hasOlder: true, nextBefore: 81 }))
      .mockResolvedValueOnce(
        page([76, 77], { hasOlder: false, nextBefore: null })
      )
      // Successful multi-page refetch advances page 0 to [121, 122] and page 1 to [101, 102].
      .mockResolvedValueOnce(
        page([121, 122], { hasOlder: true, nextBefore: 121 })
      )
      .mockResolvedValueOnce(
        page([101, 102], { hasOlder: true, nextBefore: 101 })
      )
      // Next refresh [122, 123] must compare against [121, 122] and keep older page [101, 102]!
      .mockResolvedValueOnce(
        page([122, 123], { hasOlder: true, nextBefore: 122 })
      );

    const { result } = setup();
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    await act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.messages).toHaveLength(4));

    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual([
        101, 102, 121, 122,
      ])
    );

    await act(async () => {
      await result.current.refreshLatestPage();
    });
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual([
        101, 102, 121, 122, 123,
      ])
    );
  });
});
