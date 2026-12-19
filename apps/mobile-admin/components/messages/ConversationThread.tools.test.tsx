import '@testing-library/jest-dom/vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';
import { NetworkError } from '@/lib/api-errors';

const mocks = vi.hoisted(() => ({
  thread: vi.fn(),
  api: vi.fn(),
  refetch: vi.fn(),
  back: vi.fn(),
  choose: vi.fn(),
  customer: vi.fn(),
  isFocused: vi.fn(),
}));

vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { back: mocks.back },
  useIsFocused: () => mocks.isFocused(),
  useNavigation: () => ({ isFocused: mocks.isFocused }),
}));
vi.mock('@/components/ui/AppSheetModal', () => ({
  AppSheetModal: ({
    children,
    visible,
  }: {
    children: ReactNode;
    visible: boolean;
  }) => (visible ? <div>{children}</div> : null),
}));
vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS }),
}));
vi.mock('@/hooks/useInboxCustomer', () => ({
  useInboxCustomer: () => mocks.customer(),
}));
vi.mock('@/hooks/useInboxThread', () => ({
  useInboxThread: () => mocks.thread(),
}));
vi.mock('@/lib/api-client', async () => {
  const errors = await import('@/lib/api-errors');
  return { apiClient: mocks.api, NetworkError: errors.NetworkError };
});
vi.mock('@/components/ui/AppHeaderKeyboardContainer', () => ({
  AppHeaderKeyboardContainer: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

import { messages, renderThread } from './ConversationThread.test-support';

describe('ConversationThread business tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isFocused.mockReturnValue(true);
    mocks.customer.mockReturnValue({ data: null });
    mocks.refetch.mockResolvedValue({
      isError: false,
      data: { pages: [{ messages }] },
    });
    mocks.thread.mockReturnValue({
      conversation: {
        id: 9,
        status: 'open',
        unreadCount: 0,
        customerName: 'Ada Test',
        lastActivityAt: null,
        lastMessage: null,
        tags: ['payment'],
        priority: 'high',
        followUp: false,
      },
      messages,
      merchantId: 'm1',
      isLoading: false,
      isError: false,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
      refetch: mocks.refetch,
    });
  });

  it('shows the current priority and tag count on the action bar', () => {
    renderThread();
    expect(screen.getByRole('button', { name: 'High' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Tags (1)' })
    ).toBeInTheDocument();
  });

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

  it('marks the chat Done and goes back to the list', async () => {
    mocks.api.mockResolvedValue({
      conversation: {
        id: 9,
        status: 'resolved',
        unreadCount: 0,
        customerName: 'Ada Test',
        lastActivityAt: null,
        lastMessage: null,
      },
    });
    renderThread();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    await waitFor(() => expect(mocks.back).toHaveBeenCalledTimes(1));
    const [url, init] = mocks.api.mock.calls[0];
    expect(url).toBe('/api/merchant/inbox/conversations/9');
    expect(JSON.parse(init.body)).toEqual({ status: 'resolved' });
  });

  it('sends the chosen follow-up time', async () => {
    mocks.api.mockResolvedValue({
      conversation: {
        id: 9,
        status: 'snoozed',
        unreadCount: 0,
        customerName: 'Ada Test',
        lastActivityAt: null,
        lastMessage: null,
      },
    });
    renderThread();

    fireEvent.click(screen.getByRole('button', { name: 'Follow up' }));
    fireEvent.click(screen.getByRole('button', { name: 'In 3 days' }));

    await waitFor(() => expect(mocks.api).toHaveBeenCalledTimes(1));
    expect(JSON.parse(mocks.api.mock.calls[0][1].body)).toEqual({
      followUpAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
    expect(mocks.back).not.toHaveBeenCalled();
  });

  it('does not leave the chat when Done could not be saved', async () => {
    mocks.api.mockRejectedValue(new NetworkError('no', { statusCode: 503 }));
    renderThread();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    await waitFor(() => expect(mocks.api).toHaveBeenCalledTimes(1));
    expect(mocks.back).not.toHaveBeenCalled();
  });
});

describe('ConversationThread customer card', () => {
  const profile = {
    name: 'Ada Obi',
    currency: 'NGN',
    memberSince: null,
    orderCount: 5,
    totalSpent: 412000,
    loyaltyPoints: 0,
    recentOrders: [],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks keeps implementations, so set each one a test here reads
    // (some tests override them), instead of inheriting an earlier test's.
    mocks.isFocused.mockReturnValue(true);
    mocks.customer.mockReturnValue({ data: null });
    mocks.refetch.mockResolvedValue({
      isError: false,
      data: { pages: [{ messages }] },
    });
    mocks.thread.mockReturnValue({
      conversation: {
        id: 9,
        status: 'open',
        unreadCount: 0,
        customerName: 'small-meadow-890',
        lastActivityAt: null,
        lastMessage: null,
      },
      messages,
      merchantId: 'm1',
      isLoading: false,
      isError: false,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
      refetch: mocks.refetch,
    });
  });

  it('shows who is writing when the chat is linked to a signed-in customer', () => {
    mocks.customer.mockReturnValue({ data: profile });
    renderThread();
    expect(screen.getByText('Ada Obi')).toBeInTheDocument();
    expect(
      screen.getByText(/Returning customer · 5 orders/)
    ).toBeInTheDocument();
  });

  it('shows no card for a guest chat', () => {
    mocks.customer.mockReturnValue({ data: null });
    renderThread();
    expect(screen.queryByText(/Returning customer/)).toBeNull();
    expect(screen.queryByText(/Signed-in customer/)).toBeNull();
  });

  it('bugfix: does not pop another screen when Done finishes after the owner left the chat', async () => {
    mocks.api.mockResolvedValue({
      conversation: {
        id: 9,
        status: 'resolved',
        unreadCount: 0,
        customerName: 'Ada Test',
        lastActivityAt: null,
        lastMessage: null,
      },
    });
    renderThread();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    // The owner went back (button or swipe) while the save was still running.
    mocks.isFocused.mockReturnValue(false);

    await waitFor(() => expect(mocks.isFocused).toHaveBeenCalled());
    expect(mocks.back).not.toHaveBeenCalled();
  });

  it('bugfix: says so, with a retry, when the customer lookup fails instead of looking like a guest chat', () => {
    const refetch = vi.fn();
    mocks.customer.mockReturnValue({ data: undefined, isError: true, refetch });
    renderThread();

    expect(
      screen.getByText('Customer details could not be loaded.')
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Retry loading customer details' })
    );

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('shows nothing extra for a confirmed guest chat', () => {
    mocks.customer.mockReturnValue({ data: null, isError: false });
    renderThread();

    expect(
      screen.queryByText('Customer details could not be loaded.')
    ).toBeNull();
  });

  it('bugfix: a chat already confirmed as a guest stays quiet when a later check fails', () => {
    mocks.customer.mockReturnValue({
      data: null,
      isError: true,
      refetch: vi.fn(),
    });
    renderThread();

    expect(
      screen.queryByText('Customer details could not be loaded.')
    ).toBeNull();
  });

  it('bugfix: keeps the last known customer but says it may be old when a later check fails', () => {
    const refetch = vi.fn();
    mocks.customer.mockReturnValue({ data: profile, isError: true, refetch });
    renderThread();

    expect(screen.getByText('Ada Obi')).toBeInTheDocument();
    expect(
      screen.getByText('These customer details may be out of date.')
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Customer details could not be loaded.')
    ).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'Retry loading customer details' })
    );
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
