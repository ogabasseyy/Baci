import '@testing-library/jest-dom/vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';
import { NetworkError } from '@/lib/api-errors';
import { FlashListMock } from '@/test/messages-screen-support';

const mocks = vi.hoisted(() => ({
  thread: vi.fn(),
  api: vi.fn(),
  refetch: vi.fn(),
  back: vi.fn(),
  push: vi.fn(),
  choose: vi.fn(),
  customer: vi.fn(),
  priorChats: vi.fn(),
  isFocused: vi.fn(),
}));

vi.mock('@shopify/flash-list', () => ({ FlashList: FlashListMock }));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { back: mocks.back, push: mocks.push },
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
vi.mock('@/hooks/useInboxPriorChats', () => ({
  useInboxPriorChats: () => mocks.priorChats(),
}));
vi.mock('@/hooks/useInboxThread', () => ({
  useInboxThread: (...args: unknown[]) => mocks.thread(...args),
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

import { at, messages, renderThread } from './ConversationThread.test-support';

describe('ConversationThread', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.customer.mockReturnValue({ data: null });
    mocks.priorChats.mockReturnValue({ data: [] });
    mocks.isFocused.mockReturnValue(true);
    mocks.refetch.mockResolvedValue({
      isError: false,
      data: { pages: [{ messages }] },
    });
    mocks.thread.mockReturnValue({
      conversation: { customerName: 'Ada Test' },
      messages,
      merchantId: 'm1',
      isLoading: false,
      isError: false,
      hasNextPage: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      fetchNextPage: vi.fn(),
      refetch: mocks.refetch,
    });
  });

  it('shows shopper, assistant and store messages as distinct', () => {
    renderThread();

    expect(screen.getByText('Is the phone in stock?')).toBeInTheDocument();
    expect(screen.getByText('Assistant (automatic reply)')).toBeInTheDocument();
    expect(screen.getByText(/^You · /)).toBeInTheDocument();
  });

  it('shows an error with retry when the thread cannot load', () => {
    mocks.thread.mockReturnValue({
      ...mocks.thread(),
      messages: [],
      isError: true,
    });
    renderThread();
    fireEvent.click(screen.getByRole('button', { name: 'Tap to retry' }));
    expect(mocks.refetch).toHaveBeenCalled();
  });

  it('does not carry the draft into a different merchant inbox', () => {
    const { refresh } = renderThread();
    fireEvent.change(screen.getByLabelText('Reply'), {
      target: { value: 'Only in store A' },
    });
    mocks.thread.mockReturnValue({ ...mocks.thread(), merchantId: 'm2' });
    refresh();
    expect(screen.getByLabelText('Reply')).toHaveValue('');
  });
  it('sends a reply optimistically and clears the box immediately', async () => {
    mocks.api.mockResolvedValue({
      message: {
        id: 4,
        sender: 'store',
        kind: 'text',
        text: 'Come by today',
        createdAt: at(3),
      },
    });
    renderThread();

    fireEvent.change(screen.getByLabelText('Reply'), {
      target: { value: 'Come by today' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));

    expect(screen.getByLabelText('Reply')).toHaveValue('');
    await waitFor(() => expect(mocks.api).toHaveBeenCalledTimes(1));
  });

  it('shows an inline failed bubble with Retry when sending fails', async () => {
    mocks.api.mockRejectedValue(new NetworkError('no', { statusCode: 403 }));
    renderThread();

    fireEvent.change(screen.getByLabelText('Reply'), {
      target: { value: 'Come by today' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));

    expect(
      await screen.findByText(/Not sent · Tap to retry/)
    ).toBeInTheDocument();
    expect(screen.getByText('Come by today')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry sending' })).toBeEnabled();
  });

  it('shows storefront context and expandable previous chats when available', () => {
    mocks.thread.mockReturnValue({
      ...mocks.thread(),
      conversation: {
        customerName: 'Dry Cherry',
        refererPath: '/smartphones/iphone-15-pro',
        contactId: 55,
      },
    });
    mocks.priorChats.mockReturnValue({
      data: [
        {
          id: 2,
          status: 'resolved',
          unreadCount: 0,
          customerName: 'Dry Cherry',
          lastActivityAt: at(1),
          lastMessage: {
            id: 99,
            sender: 'customer',
            kind: 'text',
            text: 'Earlier warranty question',
            createdAt: at(1),
          },
        },
      ],
    });
    renderThread();

    expect(
      screen.getByText('Viewing /smartphones/iphone-15-pro')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText('1 previous chat'));
    fireEvent.click(screen.getByText('Earlier warranty question'));
    expect(mocks.push).toHaveBeenCalledWith('/(admin)/messages/2');
  });

  it('passes navigation focus state to useInboxThread', () => {
    mocks.isFocused.mockReturnValue(false);
    renderThread();
    expect(mocks.thread).toHaveBeenCalledWith(9, { isFocused: false });
  });

  it('shows a retry button when loading earlier messages fails', () => {
    const fetchNextPage = vi.fn();
    mocks.thread.mockReturnValue({
      ...mocks.thread(),
      hasNextPage: true,
      isFetchNextPageError: true,
      fetchNextPage,
    });
    renderThread();

    fireEvent.click(
      screen.getByText('Could not load earlier messages · Tap to retry')
    );
    expect(fetchNextPage).toHaveBeenCalledOnce();
  });
});
