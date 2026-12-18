import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { inboxConversationsKey } from '@/lib/inbox-query-keys';
import type { InboxMessage, InboxThreadPage } from '@/schemas/merchant-inbox';

const mocks = vi.hoisted(() => ({
  merchant: vi.fn(),
  fetchThread: vi.fn(),
  markRead: vi.fn(),
  realtime: vi.fn(),
  appState: {
    currentState: 'active',
    listeners: new Set<(state: string) => void>(),
    addEventListener(
      _event: string,
      listener: (state: string) => void
    ): { remove: () => void } {
      mocks.appState.listeners.add(listener);
      return { remove: () => mocks.appState.listeners.delete(listener) };
    },
    emit(next: string) {
      mocks.appState.currentState = next;
      for (const listener of mocks.appState.listeners) listener(next);
    },
  },
}));

vi.mock('react-native', () => ({ AppState: mocks.appState }));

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

function setup(initialFocused = true, id = 7) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    ({ isFocused }: { isFocused: boolean }) =>
      useInboxThread(id, { isFocused }),
    { initialProps: { isFocused: initialFocused }, wrapper }
  );
  return { ...hook, client };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.appState.currentState = 'active';
  mocks.appState.listeners.clear();
  mocks.merchant.mockReturnValue({ merchant: { id: 'm1' } });
  mocks.realtime.mockReturnValue({ connected: false });
  mocks.markRead.mockResolvedValue(undefined);
});

describe('useInboxThread read-state tracking', () => {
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

    await act(async () => {
      await result.current.refreshLatestPage();
    });
    await waitFor(() => expect(mocks.markRead).toHaveBeenCalledTimes(2));

    await act(async () => {
      await result.current.refreshLatestPage();
    });
    expect(mocks.markRead).toHaveBeenCalledTimes(2);
  });

  it('marks newly received unread messages read while the thread remains open', async () => {
    mocks.fetchThread.mockResolvedValueOnce(page([10])).mockResolvedValueOnce(
      page([10, 11], {
        conversation: {
          id: 7,
          status: 'open',
          unreadCount: 1,
          customerName: 'Dry Cherry',
          lastActivityAt: '2026-12-13T12:01:00Z',
          lastMessage: msg(11),
        },
        ownershipToken: 'proof-new',
      })
    );

    const { result } = setup();
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    expect(mocks.markRead).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.refreshLatestPage();
    });
    await waitFor(() =>
      expect(mocks.markRead).toHaveBeenCalledWith(7, 'proof-new')
    );
    expect(mocks.markRead).toHaveBeenCalledTimes(1);
  });

  it('keeps messages unread while covered in navigation stack and marks read on focus', async () => {
    mocks.fetchThread.mockResolvedValueOnce(page([10])).mockResolvedValueOnce(
      page([10, 11], {
        conversation: {
          id: 7,
          status: 'open',
          unreadCount: 1,
          customerName: 'Dry Cherry',
          lastActivityAt: '2026-12-13T12:01:00Z',
          lastMessage: msg(11),
        },
        ownershipToken: 'proof-covered',
      })
    );

    const { result, rerender, client } = setup(true);
    client.setQueryData(inboxConversationsKey('m1'), {
      pages: [
        {
          conversations: [{ id: 7, unreadCount: 1 }],
          nextPage: null,
        },
      ],
      pageParams: [1],
    });
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    rerender({ isFocused: false });
    await act(async () => {
      await result.current.refreshLatestPage();
    });

    expect(mocks.markRead).not.toHaveBeenCalled();
    const listCache = client.getQueryData<{
      pages: Array<{
        conversations: Array<{ id: number; unreadCount: number }>;
      }>;
    }>(inboxConversationsKey('m1'));
    expect(listCache?.pages[0]?.conversations[0]?.unreadCount).toBe(1);

    rerender({ isFocused: true });
    await waitFor(() =>
      expect(mocks.markRead).toHaveBeenCalledWith(7, 'proof-covered')
    );
  });

  it('keeps messages unread while app is backgrounded and marks read on foreground', async () => {
    mocks.fetchThread.mockResolvedValueOnce(page([10])).mockResolvedValueOnce(
      page([10, 12], {
        conversation: {
          id: 7,
          status: 'open',
          unreadCount: 1,
          customerName: 'Dry Cherry',
          lastActivityAt: '2026-12-13T12:02:00Z',
          lastMessage: msg(12),
        },
        ownershipToken: 'proof-bg',
      })
    );

    const { result } = setup(true);
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    act(() => {
      mocks.appState.emit('background');
    });
    await act(async () => {
      await result.current.refreshLatestPage();
    });
    expect(mocks.markRead).not.toHaveBeenCalled();

    act(() => {
      mocks.appState.emit('active');
    });
    await waitFor(() =>
      expect(mocks.markRead).toHaveBeenCalledWith(7, 'proof-bg')
    );
  });
});

it('waits until a customer receipt is loaded before marking a direct chat read', async () => {
  const id = 4000000000001;
  const conversation = { ...page([]).conversation, id, unreadCount: 1 };
  mocks.fetchThread
    .mockReset()
    .mockResolvedValueOnce(
      page([10], {
        conversation,
        ownershipToken: undefined,
        hasOlder: true,
        nextBefore: 10,
      })
    )
    .mockResolvedValueOnce(
      page([9], { conversation, ownershipToken: 'direct:4000000000001:9' })
    );
  const { result } = setup(true, id);
  await waitFor(() => expect(result.current.hasNextPage).toBe(true));
  expect(mocks.markRead).not.toHaveBeenCalled();
  await act(async () => {
    await result.current.fetchNextPage();
  });
  await waitFor(() =>
    expect(mocks.markRead).toHaveBeenCalledWith(id, 'direct:4000000000001:9')
  );
});
