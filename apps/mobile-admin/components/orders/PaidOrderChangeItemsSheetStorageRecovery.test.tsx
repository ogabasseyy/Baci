import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { PaidOrderChangeItemsSheet } from './PaidOrderChangeItemsSheet';

vi.mock('@react-native-vector-icons/ionicons', () => ({ default: () => null }));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('@/hooks/orders/authenticated-fetch', () => ({}));
vi.mock('@/lib/api-base-url', () => ({ BASE_URL: 'https://test.invalid' }));
vi.mock('@/utils/uuid', () => ({ generateUUID: () => 'fixture-key' }));
vi.mock('@/components/ui/AppSheetModal', () => ({
  AppSheetModal: ({ children }: { children: ReactNode }) => (
    <section>{children}</section>
  ),
}));
vi.mock('react-native', () => ({
  TextInput: () => <input />,
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
  }: {
    children: ReactNode;
    onPress: () => void;
  }) => (
    <button onClick={onPress} type="button">
      {children}
    </button>
  ),
}));

it('offers a saved-confirmation read retry after storage fails', async () => {
  const recover = vi.fn().mockResolvedValue(undefined);
  render(
    <PaidOrderChangeItemsSheet
      orderId="order"
      items={[]}
      formatPrice={String}
      amendment={{
        workspaceLoading: false,
        isVerifiedFunding: false,
        canStart: false,
        canRefund: false,
        workspaceError: false,
        workspaceFresh: true,
        summary: null,
        verification: null,
        operatorId: 'operator',
        refreshOrder: vi.fn(),
        pending: null,
        pendingUnreadable: true,
        pendingUnreadableReason: 'storage-read',
        recoverUnreadableConfirmation: recover,
        confirm: vi.fn(),
        checkConfirmation: vi.fn(),
      }}
      onClose={vi.fn()}
    />
  );
  expect(
    screen.getByRole('button', { name: 'Retry reading confirmation' })
  ).toBeDefined();
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Retry reading confirmation' })
    );
  });
  await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce());
});

it('offers status and cleanup recovery after local removal fails', async () => {
  const recover = vi.fn().mockResolvedValue(undefined);
  render(
    <PaidOrderChangeItemsSheet
      orderId="order"
      items={[]}
      formatPrice={String}
      amendment={{
        workspaceLoading: false,
        isVerifiedFunding: false,
        canStart: false,
        canRefund: false,
        workspaceError: false,
        workspaceFresh: true,
        summary: null,
        verification: null,
        operatorId: 'operator',
        refreshOrder: vi.fn(),
        pending: null,
        pendingUnreadable: true,
        pendingUnreadableReason: 'storage-cleanup',
        recoverUnreadableConfirmation: recover,
        confirm: vi.fn(),
        checkConfirmation: vi.fn(),
      }}
      onClose={vi.fn()}
    />
  );
  expect(screen.getByText(/confirmation result was received/i)).toBeDefined();
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Confirm order status and clear request',
      })
    );
  });
  await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce());
  expect(
    screen.getByText(/order status reloaded and saved request cleared/i)
  ).toBeDefined();
});
