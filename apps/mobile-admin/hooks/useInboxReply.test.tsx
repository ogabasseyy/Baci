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
  ownershipToken?: string,
  client = new QueryClient(),
  merchantId = 'm1'
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    () =>
      useInboxReply({
        conversationId: 5,
        merchantId,
        ownershipToken,
        refreshThread,
      }),
    { wrapper }
  );
  return { ...hook, client, refreshThread };
}

describe('useInboxReply (optimistic send queue)', () => {
  beforeEach(() => sendInboxReply.mockReset());

  it('consumes a tap once even before React repaints the composer', async () => {
    apiClient.mockResolvedValue({ message: sent });
    const { result } = setup();
    act(() => result.current.setDraft('Hello'));
    await act(async () => {
      await Promise.all([result.current.send(3), result.current.send(3)]);
    });
    expect(apiClient).toHaveBeenCalledOnce();
  });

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
      vi.fn(async () => [
        {
          ...sent,
          id: 11,
          clientMessageId: JSON.parse(sendInboxReply.mock.calls[0][1].body)
            .clientMessageId,
        },
      ])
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

  it('never credits a legacy text match to this operator or silently retries it', async () => {
    sendInboxReply.mockRejectedValueOnce(
      new NetworkError('slow', { isTimeout: true })
    );
    const { result } = setup(vi.fn(async () => [{ ...sent, id: 11 }]));
    act(() => result.current.setDraft('Hello'));
    await act(() => result.current.send(3));
    const id = result.current.optimisticMessages[0].clientMessageId;
    await act(() => result.current.retryMessage(id));
    expect(result.current.status).toBe('unconfirmed');
    expect(sendInboxReply).toHaveBeenCalledTimes(1);
    const close = vi.fn();
    await act(async () => {
      await expect(result.current.closeAfterReplies(close)).rejects.toThrow();
    });
    expect(close).not.toHaveBeenCalled();
  });
  it('keeps rejected replies and the Done barrier with their original store after remount', async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    sendInboxReply.mockImplementationOnce(async () => {
      await gate;
      throw new NetworkError('failed', { statusCode: 403 });
    });
    const first = setup();
    act(() => first.result.current.setDraft('Store A only'));
    let delivery = Promise.resolve();
    act(() => {
      delivery = first.result.current.send(3);
    });
    const id = first.result.current.optimisticMessages[0].clientMessageId;
    await waitFor(() => expect(sendInboxReply).toHaveBeenCalledTimes(1));
    first.unmount();
    const other = setup(undefined, undefined, first.client, 'm2');
    expect(other.result.current.optimisticMessages).toEqual([]);
    release();
    await delivery;
    other.unmount();
    const back = setup(undefined, undefined, first.client);
    expect(back.result.current.optimisticMessages).toMatchObject([
      { clientMessageId: id, text: 'Store A only', deliveryStatus: 'failed' },
    ]);
    const close = vi.fn();
    await act(async () => {
      await expect(
        back.result.current.closeAfterReplies(close)
      ).rejects.toThrow();
    });
    expect(close).not.toHaveBeenCalled();
    sendInboxReply.mockResolvedValueOnce({ message: sent });
    await act(() => back.result.current.retryMessage(id));
    expect(
      JSON.parse(sendInboxReply.mock.calls[1][1].body).clientMessageId
    ).toBe(id);
    await act(async () => {
      await back.result.current.closeAfterReplies(close);
    });
    expect(close).toHaveBeenCalledOnce();
  });
  it('shares delivery order across a remount and drops queued work after logout', async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    sendInboxReply.mockImplementationOnce(async () => {
      await gate;
      return { message: sent };
    });
    const first = setup();
    act(() => first.result.current.setDraft('First'));
    let one = Promise.resolve();
    act(() => {
      one = first.result.current.send(3);
    });
    await waitFor(() => expect(sendInboxReply).toHaveBeenCalledOnce());
    first.unmount();
    const back = setup(undefined, undefined, first.client);
    act(() => back.result.current.setDraft('Second'));
    let two = Promise.resolve();
    act(() => {
      two = back.result.current.send(3);
    });
    expect(back.result.current.optimisticMessages.map((m) => m.text)).toEqual([
      'First',
      'Second',
    ]);
    back.unmount();
    first.client.clear();
    release();
    await Promise.all([one, two]);
    expect(sendInboxReply).toHaveBeenCalledOnce();
    expect(
      setup(undefined, undefined, first.client).result.current
        .optimisticMessages
    ).toEqual([]);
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
});
