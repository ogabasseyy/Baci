import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ update: vi.fn() }));

vi.mock('@/lib/merchant-inbox-api', () => ({
  updateInboxConversation: mocks.update,
}));

import { useInboxManage } from './useInboxManage';

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

const render = () =>
  renderHook(() => useInboxManage({ conversationId: 9, merchantId: 'm1' }), {
    wrapper,
  });

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  mocks.update.mockResolvedValue({ id: 9 });
});

describe('useInboxManage', () => {
  it('sends the change for this chat and refreshes the lists and thread', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = render();

    await act(() => result.current.update({ status: 'resolved' }));

    expect(mocks.update).toHaveBeenCalledWith(9, { status: 'resolved' });
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(4));
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['inbox-conversations', 'm1'],
    });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['inbox-thread', 'm1', 9],
    });
    // bugfix: search results showed the old status/priority/tags after a change
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['inbox-search', 'm1'],
    });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['inbox-waiting-count', 'm1'],
    });
  });

  it('rejects when the change cannot be saved, and still refreshes', async () => {
    mocks.update.mockRejectedValue(new Error('down'));
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = render();

    await expect(
      act(() => result.current.update({ priority: 'high' }))
    ).rejects.toThrow('down');

    await waitFor(() => expect(result.current.hasError).toBe(true));
    expect(invalidate).toHaveBeenCalled();
  });

  it('bugfix: runs overlapping changes one after another', async () => {
    const order: string[] = [];
    let release: () => void = () => {};
    mocks.update.mockImplementation(
      (_id: number, change: { addTags?: string[] }) => {
        order.push(`start:${change.addTags?.[0]}`);
        if (change.addTags?.[0] === 'first') {
          return new Promise((resolve) => {
            release = () => {
              order.push('end:first');
              resolve({ id: 9 });
            };
          });
        }
        order.push(`end:${change.addTags?.[0]}`);
        return Promise.resolve({ id: 9 });
      }
    );
    const { result } = render();

    let both: Promise<unknown[]> = Promise.resolve([]);
    act(() => {
      both = Promise.all([
        result.current.update({ addTags: ['first'] }),
        result.current.update({ addTags: ['second'] }),
      ]);
    });
    await waitFor(() => expect(order).toEqual(['start:first']));

    await act(async () => {
      release();
      await both;
    });

    expect(order).toEqual([
      'start:first',
      'end:first',
      'start:second',
      'end:second',
    ]);
  });

  it('lets the next change run after one fails', async () => {
    mocks.update
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ id: 9 });
    const { result } = render();

    await expect(
      act(() => result.current.update({ addTags: ['a'] }))
    ).rejects.toThrow('down');
    await act(() => result.current.update({ addTags: ['b'] }));

    expect(mocks.update).toHaveBeenCalledTimes(2);
  });

  it('rolls back only mutated conversation fields without discarding concurrent pages or replies', async () => {
    let rejectUpdate: (err: Error) => void = () => {};
    mocks.update.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectUpdate = reject;
        })
    );
    const key = ['inbox-thread', 'm1', 9];
    client.setQueryData(key, {
      pages: [
        {
          conversation: {
            id: 9,
            status: 'open',
            unreadCount: 0,
            customerName: 'Dry Cherry',
            priority: null,
            tags: ['vip'],
            lastActivityAt: '2026-12-13T12:00:00Z',
            lastMessage: null,
          },
          messages: [
            {
              id: 10,
              sender: 'customer',
              kind: 'text',
              text: 'Initial',
              createdAt: '2026-12-13T12:00:00Z',
            },
          ],
          hasOlder: true,
          nextBefore: 10,
        },
      ],
      pageParams: [undefined],
    });

    const { result } = render();
    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      pending = result.current.update({ priority: 'high' }).catch(() => {});
    });

    // While update is in flight, a reply is appended and an older page loads.
    await waitFor(() => {
      const data = client.getQueryData<{
        pages: Array<{ conversation: { priority: string | null } }>;
      }>(key);
      expect(data?.pages[0].conversation.priority).toBe('high');
    });
    client.setQueryData(key, (current: unknown) => {
      const typed = current as {
        pages: Array<{ messages: unknown[]; conversation: unknown }>;
        pageParams: unknown[];
      };
      return {
        pages: [
          {
            ...typed.pages[0],
            messages: [
              ...typed.pages[0].messages,
              {
                id: 11,
                sender: 'store',
                kind: 'text',
                text: 'Accepted reply',
                createdAt: '2026-12-13T12:01:00Z',
              },
            ],
          },
          {
            conversation: typed.pages[0].conversation,
            messages: [
              {
                id: 5,
                sender: 'customer',
                kind: 'text',
                text: 'Older history',
                createdAt: '2026-12-13T11:00:00Z',
              },
            ],
            hasOlder: false,
            nextBefore: null,
          },
        ],
        pageParams: [undefined, 10],
      };
    });

    await act(async () => {
      rejectUpdate(new Error('network fail'));
      await pending;
    });

    const after = client.getQueryData<{
      pages: Array<{
        conversation: { priority: string | null; tags: string[] };
        messages: Array<{ id: number }>;
      }>;
    }>(key);
    expect(after?.pages).toHaveLength(2);
    expect(after?.pages[0].conversation.priority).toBeNull();
    expect(after?.pages[0].conversation.tags).toEqual(['vip']);
    expect(after?.pages[0].messages.map((m) => m.id)).toEqual([10, 11]);
    expect(after?.pages[1].messages.map((m) => m.id)).toEqual([5]);
  });
});

it('finishes Done after the server commits while slow list refreshes run in the background', async () => {
  let release = () => {};
  const refresh = new Promise<void>((resolve) => {
    release = resolve;
  });
  const invalidate = vi
    .spyOn(client, 'invalidateQueries')
    .mockReturnValue(refresh);
  const { result } = render();
  const completed = vi.fn();
  let pending: Promise<unknown> = Promise.resolve();
  act(() => {
    pending = result.current.update({ status: 'resolved' }).then(completed);
  });
  await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(4));
  try {
    expect(completed).toHaveBeenCalledOnce();
  } finally {
    await act(async () => {
      release();
      await pending;
    });
  }
});

it('cancels a stale thread refresh before each optimistic update', async () => {
  const cancel = vi.spyOn(client, 'cancelQueries');
  const write = vi.spyOn(client, 'setQueryData');
  const { result } = render();
  await act(() => result.current.update({ priority: 'high' }));
  await act(() => result.current.update({ addTags: ['test'] }));
  expect(cancel).toHaveBeenCalledWith({ queryKey: ['inbox-thread', 'm1', 9] });
  expect(cancel.mock.invocationCallOrder[1]).toBeLessThan(
    write.mock.invocationCallOrder[1]
  );
});
