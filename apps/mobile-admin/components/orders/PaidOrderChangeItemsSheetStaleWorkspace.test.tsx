import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { PaidOrderChangeItemsSheet } from './PaidOrderChangeItemsSheet';

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('@/hooks/orders/authenticated-fetch', () => ({}));
vi.mock('@/lib/api-base-url', () => ({ BASE_URL: 'https://test.invalid' }));
vi.mock('@/utils/uuid', () => ({ generateUUID: () => 'fixture-key' }));
vi.mock('@/lib/paid-order-amendment-api', () => ({
  paidOrderAmendment: { search: vi.fn(), preview: vi.fn() },
}));
vi.mock('@/hooks/orders/usePaidOrderAmendmentPayment', () => ({
  usePaidOrderAmendmentPayment: () => ({
    canRecordStaffTopUp: false,
    paymentFields: {},
    paymentReady: true,
    reset: vi.fn(),
  }),
}));
vi.mock('@/components/ui/AppSheetModal', () => ({
  AppSheetModal: ({ children }: { children: ReactNode }) => (
    <section>{children}</section>
  ),
}));
vi.mock('react-native', () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  TextInput: ({
    accessibilityLabel,
    value,
    onChangeText,
    editable,
  }: {
    accessibilityLabel: string;
    value: string;
    onChangeText: (value: string) => void;
    editable: boolean;
  }) => (
    <input
      aria-label={accessibilityLabel}
      disabled={!editable}
      value={value}
      onChange={(event) => onChangeText(event.target.value)}
    />
  ),
  Pressable: ({
    children,
    disabled,
    onPress,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress} type="button">
      {children}
    </button>
  ),
}));

it('blocks catalog search while the order workspace is stale', () => {
  const amendment = {
    canStart: true,
    workspaceFresh: false,
    pending: null,
    pendingUnreadable: false,
  } as never;

  render(
    <PaidOrderChangeItemsSheet
      orderId="order-1"
      items={[{ id: 'line-1', name: 'Phone' }]}
      formatPrice={String}
      amendment={amendment}
      onClose={vi.fn()}
    />
  );

  const search = screen.getByRole('textbox', { name: 'Find a replacement' });
  expect(search).toBeDisabled();
  fireEvent.change(search, { target: { value: 'phone' } });
  expect(screen.getByRole('button', { name: 'Search catalog' })).toBeDisabled();
});
