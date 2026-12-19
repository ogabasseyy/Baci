import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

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

import {
  renderThread as render,
  messages as samples,
} from '../ConversationThread.test-support';

export { mocks };
export const messages = samples;
export const renderThread = render;
export function resetThreadTools() {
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
}
