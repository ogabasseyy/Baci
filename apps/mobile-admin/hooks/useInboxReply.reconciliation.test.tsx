import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '@/lib/api-errors';
import type { InboxMessage } from '@/schemas/merchant-inbox';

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
  return renderHook(
    () =>
      useInboxReply({
        conversationId: 5,
        merchantId: 'm1',
        refreshThread,
      }),
    { wrapper }
  );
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
});
