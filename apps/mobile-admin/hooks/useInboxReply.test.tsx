import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '@/lib/api-errors';
import { inboxConversationsKey } from '@/lib/inbox-query-keys';
import type { InboxMessage } from '@/schemas/merchant-inbox';

const apiClient = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', async () => {
  const errors = await import('@/lib/api-errors');
  return { apiClient, NetworkError: errors.NetworkError };
});
const sendInboxReply = apiClient;

import { useInboxReply } from './useInboxReply';

const sent: InboxMessage = {
  id: 10,
  sender: 'store',
  kind: 'text',
  text: 'Hello',
  createdAt: '2026-11-22T10:00:00Z',
};

function setup(
  refreshThread = vi.fn(async (): Promise<InboxMessage[]> => []),
  ownershipToken?: string
) {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    () =>
      useInboxReply({
        conversationId: 5,
        merchantId: 'm1',
        ownershipToken,
        refreshThread,
      }),
    { wrapper }
  );
  return { ...hook, client, refreshThread };
}

describe('useInboxReply (optimistic send queue)', () => {
  beforeEach(() => sendInboxReply.mockReset());

  it('clears the draft immediately, sends with clientMessageId + ownershipToken, and invalidates lists', async () => {
    apiClient.mockResolvedValue({ message: sent });
    const { client, result } = setup(undefined, 'proof-123');
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    act(() => result.current.setDraft('  Hello '));
    await act(() => result.current.send(3));

    expect(sendInboxReply).toHaveBeenCalledTimes(1);
    const [url, init] = sendInboxReply.mock.calls[0];
    expect(url).toBe('/api/merchant/inbox/conversations/5/messages');
    expect(init.method).toBe('POST');
    const parsed = JSON.parse(init.body);
    expect(parsed).toMatchObject({
      content: 'Hello',
      ownershipToken: 'proof-123',
    });
    expect(typeof parsed.clientMessageId).toBe('string');

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: inboxConversationsKey('m1'),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['inbox-search', 'm1'],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['inbox-waiting-count', 'm1'],
    });
    expect(result.current.status).toBe('idle');
    expect(result.current.draft).toBe('');
    expect(result.current.optimisticMessages).toHaveLength(0);
  });

  it('keeps an optimistic failed bubble and retries inline after a 4xx refusal', async () => {
    sendInboxReply.mockRejectedValueOnce(
      new NetworkError('no', { statusCode: 403 })
    );
    const { result } = setup();
    act(() => result.current.setDraft('Hello'));
    await act(() => result.current.send(3));

    expect(result.current.draft).toBe('');
    expect(result.current.status).toBe('failed');
    expect(result.current.optimisticMessages).toHaveLength(1);
    const clientId = result.current.optimisticMessages[0].clientMessageId;

    apiClient.mockResolvedValueOnce({ message: sent });
    await act(() => result.current.retryMessage(clientId));
    expect(sendInboxReply).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('idle');
    expect(result.current.optimisticMessages).toHaveLength(0);
  });

  it('does not send twice after a timeout when the first send arrived', async () => {
    sendInboxReply.mockRejectedValueOnce(
      new NetworkError('slow', { isTimeout: true })
    );
    const { result, refreshThread, client } = setup(
      vi.fn(async () => [{ ...sent, id: 11 }])
    );
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    act(() => result.current.setDraft('Hello'));
    await act(() => result.current.send(3));
    expect(result.current.status).toBe('unconfirmed');
    const clientId = result.current.optimisticMessages[0].clientMessageId;

    await act(() => result.current.retryMessage(clientId));
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['inbox-search', 'm1'],
    });
    expect(refreshThread).toHaveBeenCalledTimes(1);
    expect(sendInboxReply).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('idle');
    expect(result.current.optimisticMessages).toHaveLength(0);
  });

  it('resends after a timeout only when the thread shows it never arrived', async () => {
    sendInboxReply.mockRejectedValueOnce(
      new NetworkError('slow', { isTimeout: true })
    );
    const { result } = setup(vi.fn(async () => []));
    act(() => result.current.setDraft('Hello'));
    await act(() => result.current.send(3));
    const clientId = result.current.optimisticMessages[0].clientMessageId;

    apiClient.mockResolvedValueOnce({ message: sent });
    await act(() => result.current.retryMessage(clientId));
    expect(sendInboxReply).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('idle');
  });

  it('allows rapid back-to-back messages in order without blocking the composer', async () => {
    const order: string[] = [];
    let releaseFirst: () => void = () => {};
    sendInboxReply
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            order.push('start:first');
            releaseFirst = () => {
              order.push('end:first');
              resolve({ message: { ...sent, id: 20, text: 'First' } });
            };
          })
      )
      .mockImplementationOnce(async () => {
        order.push('start:second');
        order.push('end:second');
        return { message: { ...sent, id: 21, text: 'Second' } };
      });

    const { result } = setup();
    act(() => result.current.setDraft('First'));
    let firstSend: Promise<void> = Promise.resolve();
    act(() => {
      firstSend = result.current.send(3);
    });
    expect(result.current.draft).toBe('');
    expect(result.current.optimisticMessages).toHaveLength(1);

    // Composer stays usable immediately while first send is in flight!
    act(() => result.current.setDraft('Second'));
    expect(result.current.canSend).toBe(true);
    let secondSend: Promise<void> = Promise.resolve();
    act(() => {
      secondSend = result.current.send(3);
    });
    expect(result.current.optimisticMessages).toHaveLength(2);
    await waitFor(() => expect(order).toEqual(['start:first']));

    await act(async () => {
      releaseFirst();
      await Promise.all([firstSend, secondSend]);
    });
    expect(order).toEqual([
      'start:first',
      'end:first',
      'start:second',
      'end:second',
    ]);
    expect(result.current.optimisticMessages).toHaveLength(0);
  });

  it('dismisses an unsent failed bubble when removed', async () => {
    sendInboxReply.mockRejectedValueOnce(
      new NetworkError('no', { statusCode: 400 })
    );
    const { result } = setup();
    act(() => result.current.setDraft('Oops'));
    await act(() => result.current.send(3));
    const clientId = result.current.optimisticMessages[0].clientMessageId;

    act(() => result.current.dismissMessage(clientId));
    expect(result.current.optimisticMessages).toHaveLength(0);
    expect(result.current.status).toBe('idle');
  });

  it('does not confuse two identical queued replies when retrying an unconfirmed second send (echoed clientMessageId)', async () => {
    let releaseFirst: (v: unknown) => void = () => {};
    let firstClientId = '';
    sendInboxReply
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

    sendInboxReply.mockResolvedValueOnce({
      message: {
        ...sent,
        id: 21,
        text: 'Same text',
        clientMessageId: secondClientId,
      },
    });
    await act(() => result.current.retryMessage(secondClientId));
    // Must resend the second reply instead of matching the first reply!
    expect(sendInboxReply).toHaveBeenCalledTimes(3);
    expect(result.current.optimisticMessages).toHaveLength(0);
  });

  it('does not reuse another queued reply delivery on legacy servers without clientMessageId', async () => {
    let releaseFirst: (v: unknown) => void = () => {};
    sendInboxReply
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseFirst = resolve;
          })
      )
      .mockRejectedValueOnce(new NetworkError('slow', { isTimeout: true }));

    // Server returns only the first reply (id: 20) without clientMessageId.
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

    await waitFor(() => expect(sendInboxReply).toHaveBeenCalledTimes(1));
    await act(async () => {
      releaseFirst({ message: { ...sent, id: 20, text: 'Duplicate' } });
      await Promise.all([firstSend, secondSend]);
    });

    const secondClientId = result.current.optimisticMessages[0].clientMessageId;
    sendInboxReply.mockResolvedValueOnce({
      message: { ...sent, id: 21, text: 'Duplicate' },
    });
    await act(() => result.current.retryMessage(secondClientId));
    expect(sendInboxReply).toHaveBeenCalledTimes(3);
    expect(result.current.optimisticMessages).toHaveLength(0);
  });
});
