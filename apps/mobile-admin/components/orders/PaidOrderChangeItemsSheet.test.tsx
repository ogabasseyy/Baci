import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { PaidOrderChangeItemsSheet } from './PaidOrderChangeItemsSheet';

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

it('distinguishes lines with the same name and different conditions', () => {
  render(
    <PaidOrderChangeItemsSheet
      orderId="order"
      items={[
        { id: 'new', name: 'Tecno Pop 20', condition: 'new' },
        { id: 'used', name: 'Tecno Pop 20', display_condition: 'used' },
      ]}
      formatPrice={String}
      amendment={{
        workspaceLoading: false,
        isVerifiedFunding: false,
        canStart: true,
        canRefund: false,
        workspaceError: false,
        workspaceFresh: true,
        summary: null,
        verification: null,
        operatorId: 'operator',
        refreshOrder: vi.fn(),
        pending: null,
        pendingUnreadable: false,
        pendingUnreadableReason: null,
        recoverUnreadableConfirmation: vi.fn(),
        confirm: vi.fn(),
        checkConfirmation: vi.fn(),
      }}
      onClose={vi.fn()}
    />
  );
  expect(
    screen.getByRole('button', { name: /Tecno Pop 20.*new/i })
  ).toBeDefined();
  expect(
    screen.getByRole('button', { name: /Tecno Pop 20.*used/i })
  ).toBeDefined();
});

it('retries a pending confirmation without starting a fresh preview', async () => {
  const pending = {
    previewId: 'preview',
    idempotencyKey: 'key',
    customerAgreed: true as const,
    reason: 'Customer upgrade',
  };
  const confirm = vi.fn().mockResolvedValue('confirmed');
  const onClose = vi.fn();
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
        pending,
        pendingUnreadable: false,
        pendingUnreadableReason: null,
        recoverUnreadableConfirmation: vi.fn(),
        confirm,
        checkConfirmation: vi.fn(),
      }}
      onClose={onClose}
    />
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Retry the same confirmation' })
  );
  expect(confirm).toHaveBeenCalledExactlyOnceWith(pending);
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
});

it('offers an order reload for an unreadable saved confirmation', async () => {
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
        pendingUnreadableReason: 'invalid-payload',
        recoverUnreadableConfirmation: recover,
        confirm: vi.fn(),
        checkConfirmation: vi.fn(),
      }}
      onClose={vi.fn()}
    />
  );
  expect(screen.getByText(/saved confirmation is invalid/i)).toBeDefined();
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload order status' })
    );
  });
  await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce());
  expect(
    screen.getByText(/close and reopen change items to continue/i)
  ).toBeDefined();
});

it('offers retry only after the workspace refresh fails', () => {
  const amendment = {
    workspaceLoading: false,
    isVerifiedFunding: false,
    canStart: true,
    canRefund: false,
    workspaceError: false,
    workspaceFresh: false,
    summary: null,
    verification: null,
    operatorId: 'operator',
    refreshOrder: vi.fn(),
    pending: null,
    pendingUnreadable: false,
    pendingUnreadableReason: null,
    recoverUnreadableConfirmation: vi.fn(),
    confirm: vi.fn(),
    checkConfirmation: vi.fn(),
  };
  const props = {
    orderId: 'order',
    items: [],
    formatPrice: String,
    onClose: vi.fn(),
  };
  const { rerender } = render(
    <PaidOrderChangeItemsSheet {...props} amendment={amendment} />
  );

  expect(screen.getByText(/Refreshing order status/i)).toBeDefined();
  expect(
    screen.queryByText(/Retry item changes before confirming/i)
  ).toBeNull();

  rerender(
    <PaidOrderChangeItemsSheet
      {...props}
      amendment={{ ...amendment, workspaceError: true }}
    />
  );
  expect(
    screen.getByText(/could not be refreshed.*Retry item changes/i)
  ).toBeDefined();
});

it('shows progress while a confirmation request is in flight', () => {
  const pending = {
    previewId: 'preview',
    idempotencyKey: 'key',
    customerAgreed: true as const,
    reason: 'Customer upgrade',
  };
  const confirm = vi.fn(() => new Promise<never>(() => {}));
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
        pending,
        pendingUnreadable: false,
        pendingUnreadableReason: null,
        recoverUnreadableConfirmation: vi.fn(),
        confirm,
        checkConfirmation: vi.fn(),
      }}
      onClose={vi.fn()}
    />
  );

  fireEvent.click(
    screen.getByRole('button', { name: 'Retry the same confirmation' })
  );

  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByText('Working. Keep this sheet open.')).toBeDefined();
});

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
