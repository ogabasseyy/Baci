import '@testing-library/jest-dom/vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { NetworkError } from '@/lib/api-errors';
import {
  messages,
  mocks,
  renderThread,
  resetThreadTools,
} from './test-support/ConversationThread.tools';

describe('ConversationThread delivery and session changes', () => {
  beforeEach(resetThreadTools);
  it.each([
    true,
    false,
  ])('renders Send immediately and closes only after delivery (accepted %s)', async (accepted) => {
    const conversationId = 4_000_000_000_123;
    const ownershipToken = `direct:${conversationId}:1`;
    const thread = mocks.thread();
    mocks.thread.mockReturnValue({
      ...thread,
      conversation: { ...thread.conversation, id: conversationId },
      ownershipToken,
    });
    let release = () => {};
    const delivery = new Promise<void>((resolve) => {
      release = resolve;
    });
    mocks.api.mockImplementation(async (_url: string, init: RequestInit) => {
      if (init.method === 'POST') {
        await delivery;
        if (!accepted) throw new NetworkError('no', { statusCode: 403 });
        return { message: { ...messages[2], id: 4, text: 'QA received' } };
      }
      return {
        conversation: {
          id: conversationId,
          status: 'resolved',
          unreadCount: 0,
          customerName: 'Ada',
          lastActivityAt: null,
          lastMessage: null,
        },
      };
    });
    renderThread(conversationId);
    fireEvent.change(screen.getByLabelText('Reply'), {
      target: { value: 'QA received' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(screen.getByText('QA received')).toBeVisible();
    expect(screen.getByLabelText('Reply')).toHaveValue('');
    expect(screen.getByLabelText('Reply')).toBeEnabled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    });
    expect(mocks.api.mock.calls.map(([, init]) => init.method)).toEqual([
      'POST',
    ]);
    expect(JSON.parse(mocks.api.mock.calls[0][1].body)).toMatchObject({
      merchantId: 'm1',
      ownershipToken,
      content: 'QA received',
    });
    expect(mocks.back).not.toHaveBeenCalled();
    await act(async () => {
      release();
    });
    if (accepted) {
      await waitFor(() => expect(mocks.back).toHaveBeenCalledOnce());
      expect(
        mocks.api.mock.calls[1][1].headers['x-inbox-ownership-token']
      ).toBe(ownershipToken);
      expect(mocks.api.mock.calls.map(([, init]) => init.method)).toEqual([
        'POST',
        'PATCH',
      ]);
    } else {
      expect(
        await screen.findByRole('button', { name: 'Retry sending' })
      ).toBeEnabled();
      expect(mocks.api).toHaveBeenCalledOnce();
      expect(mocks.back).not.toHaveBeenCalled();
    }
  });

  it.each([
    'POST',
    'PATCH',
  ])('never closes or navigates a replacement merchant session during %s', async (method) => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const thread = mocks.thread();
    mocks.api.mockImplementation(async (_url: string, init: RequestInit) => {
      if (init.method === method) await gate;
      return init.method === 'POST'
        ? { message: { ...messages[2], id: 4, text: 'Store A' } }
        : { conversation: { ...thread.conversation, status: 'resolved' } };
    });
    const { refresh } = renderThread();
    fireEvent.change(screen.getByLabelText('Reply'), {
      target: { value: 'Store A' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(mocks.api.mock.calls.at(-1)?.[1].method).toBe(method)
    );
    mocks.thread.mockReturnValue({ ...thread, merchantId: 'm2' });
    refresh();
    await act(async () => {
      release();
    });
    expect(mocks.api).toHaveBeenCalledTimes(method === 'POST' ? 1 : 2);
    expect(mocks.back).not.toHaveBeenCalled();
  });
});
