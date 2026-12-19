import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '@/lib/api-errors';
import { inboxThreadKey } from '@/lib/inbox-query-keys';
import type { InboxMessage, InboxThreadPage } from '@/schemas/merchant-inbox';

const apiClient = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', async () => {
  const errors = await import('@/lib/api-errors');
  return { apiClient, NetworkError: errors.NetworkError };
});

import { useInboxReply } from './useInboxReply';

const sent: InboxMessage = {
  id: 10,
  sender: 'store',
  kind: 'text',
  text: 'Hello',
  createdAt: '2026-11-22T10:00:00Z',
};

function setup(refreshThread = vi.fn(async (): Promise<InboxMessage[]> => [])) {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    () =>
      useInboxReply({
        conversationId: 5,
        merchantId: 'm1',
        refreshThread,
      }),
    { wrapper }
  );
  return { ...hook, client };
}

function threadPage(
  messages: InboxMessage[],
  hasOlder: boolean,
  nextBefore: number | null
): InboxThreadPage {
  return {
    conversation: {
      id: 5,
      status: 'open',
      unreadCount: 0,
      customerName: 'Dry Cherry',
      lastActivityAt: '2026-11-22T10:00:00Z',
      lastMessage: null,
    },
    messages,
    hasOlder,
    nextBefore,
  };
}

describe('useInboxReply duplicate-reply reconciliation', () => {
  beforeEach(() => apiClient.mockReset());

  it('does not confuse two identical queued replies when retrying an unconfirmed second send (echoed clientMessageId)', async () => {
    let releaseFirst: (v: unknown) => void = () => {};
    let firstClientId = '';
    apiClient
      .mockImplementationOnce(
        (_url: string, init: { body: string }) =>
          new Promise((resolve) => {
            firstClientId = JSON.parse(init.body).clientMessageId;
            releaseFirst = resolve;
          })
      )
      .mockRejectedValueOnce(new NetworkError('slow', { isTimeout: true }));

    const refreshThread = vi.fn(async () => [
      { ...sent, id: 20, text: 'Same text', clientMessageId: firstClientId },
    ]);
    const { result } = setup(refreshThread);

    act(() => result.current.setDraft('Same text'));
    let firstSend: Promise<void> = Promise.resolve();
    act(() => {
      firstSend = result.current.send(3);
    });
    act(() => result.current.setDraft('Same text'));
    let secondSend: Promise<void> = Promise.resolve();
    act(() => {
      secondSend = result.current.send(3);
    });

    await waitFor(() => expect(firstClientId).not.toBe(''));
    await act(async () => {
      releaseFirst({
        message: {
          ...sent,
          id: 20,
          text: 'Same text',
          clientMessageId: firstClientId,
        },
      });
      await Promise.all([firstSend, secondSend]);
    });

    expect(result.current.optimisticMessages).toHaveLength(1);
    const secondClientId = result.current.optimisticMessages[0].clientMessageId;
    expect(secondClientId).not.toBe(firstClientId);

    apiClient.mockResolvedValueOnce({
      message: {
        ...sent,
        id: 21,
        text: 'Same text',
        clientMessageId: secondClientId,
      },
    });
    await act(() => result.current.retryMessage(secondClientId));
    expect(apiClient).toHaveBeenCalledTimes(3);
    expect(result.current.optimisticMessages).toHaveLength(0);
  });

  it('does not reuse another queued reply delivery on legacy servers without clientMessageId', async () => {
    let releaseFirst: (v: unknown) => void = () => {};
    apiClient
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseFirst = resolve;
          })
      )
      .mockRejectedValueOnce(new NetworkError('slow', { isTimeout: true }));

    const refreshThread = vi.fn(async () => [
      { ...sent, id: 20, text: 'Duplicate' },
    ]);
    const { result } = setup(refreshThread);

    act(() => result.current.setDraft('Duplicate'));
    let firstSend: Promise<void> = Promise.resolve();
    act(() => {
      firstSend = result.current.send(3);
    });
    act(() => result.current.setDraft('Duplicate'));
    let secondSend: Promise<void> = Promise.resolve();
    act(() => {
      secondSend = result.current.send(3);
    });

    await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(1));
    await act(async () => {
      releaseFirst({ message: { ...sent, id: 20, text: 'Duplicate' } });
      await Promise.all([firstSend, secondSend]);
    });

    const secondClientId = result.current.optimisticMessages[0].clientMessageId;
    apiClient.mockResolvedValueOnce({
      message: { ...sent, id: 21, text: 'Duplicate' },
    });
    await act(() => result.current.retryMessage(secondClientId));
    expect(apiClient).toHaveBeenCalledTimes(3);
    expect(result.current.optimisticMessages).toHaveLength(0);
  });

  it('pages back through lastKnownId and avoids resending when the reply fell off page 0', async () => {
    let sentClientId = '';
    apiClient
      .mockImplementationOnce((_url: string, init: { body: string }) => {
        sentClientId = JSON.parse(init.body).clientMessageId;
        return Promise.reject(new NetworkError('slow', { isTimeout: true }));
      })
      // History is read after the POST has assigned its message ID.
      .mockImplementationOnce(async () =>
        threadPage(
          [
            {
              ...sent,
              id: 12,
              text: 'Burst reply',
              clientMessageId: sentClientId,
            },
          ],
          true,
          10
        )
      );

    const page0Messages: InboxMessage[] = [
      { ...sent, id: 30, sender: 'customer', text: 'Newer 30' },
      { ...sent, id: 31, sender: 'customer', text: 'Newer 31' },
    ];
    const { result, client } = setup(vi.fn(async () => page0Messages));
    client.setQueryData(inboxThreadKey('m1', 5), {
      pages: [threadPage(page0Messages, true, 30)],
      pageParams: [undefined],
    });

    act(() => result.current.setDraft('Burst reply'));
    await act(() => result.current.send(10));
    const clientId = result.current.optimisticMessages[0].clientMessageId;
    expect(sentClientId).toBe(clientId);

    // Refresh returns page 0 (ids 30..31); reconcile must fetch before=30 and find id 12.
    await act(() => result.current.retryMessage(clientId));
    expect(apiClient).toHaveBeenCalledTimes(2);
    expect(apiClient).toHaveBeenLastCalledWith(
      '/api/merchant/inbox/conversations/5/messages?before=30'
    );
    expect(result.current.optimisticMessages).toHaveLength(0);
    expect(result.current.status).toBe('idle');
  });

  it('resends only after paging back through lastKnownId confirms the reply is absent', async () => {
    apiClient
      .mockRejectedValueOnce(new NetworkError('slow', { isTimeout: true }))
      .mockResolvedValueOnce(
        threadPage(
          [{ ...sent, id: 9, sender: 'customer', text: 'Old 9' }],
          false,
          null
        )
      )
      .mockResolvedValueOnce({
        message: { ...sent, id: 32, text: 'Retry me' },
      });

    const page0Messages: InboxMessage[] = [
      { ...sent, id: 30, sender: 'customer', text: 'Newer 30' },
    ];
    const { result, client } = setup(vi.fn(async () => page0Messages));
    client.setQueryData(inboxThreadKey('m1', 5), {
      pages: [threadPage(page0Messages, true, 30)],
      pageParams: [undefined],
    });

    act(() => result.current.setDraft('Retry me'));
    await act(() => result.current.send(10));
    const clientId = result.current.optimisticMessages[0].clientMessageId;

    await act(() => result.current.retryMessage(clientId));
    expect(apiClient).toHaveBeenCalledTimes(3);
    expect(apiClient.mock.calls[1]?.[0]).toBe(
      '/api/merchant/inbox/conversations/5/messages?before=30'
    );
    expect(apiClient.mock.calls[2]?.[1]).toMatchObject({ method: 'POST' });
    expect(result.current.optimisticMessages).toHaveLength(0);
  });

  it('stays unconfirmed and does not resend if paging back fails before reaching lastKnownId', async () => {
    apiClient
      .mockRejectedValueOnce(new NetworkError('slow', { isTimeout: true }))
      .mockRejectedValueOnce(new NetworkError('offline', { isTimeout: true }));

    const page0Messages: InboxMessage[] = [
      { ...sent, id: 30, sender: 'customer', text: 'Newer 30' },
    ];
    const { result, client } = setup(vi.fn(async () => page0Messages));
    client.setQueryData(inboxThreadKey('m1', 5), {
      pages: [threadPage(page0Messages, true, 30)],
      pageParams: [undefined],
    });

    act(() => result.current.setDraft('Keep safe'));
    await act(() => result.current.send(10));
    const clientId = result.current.optimisticMessages[0].clientMessageId;

    await act(() => result.current.retryMessage(clientId));
    expect(apiClient).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('unconfirmed');
    expect(result.current.optimisticMessages).toHaveLength(1);
  });
});
