import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { PaidOrderChangeItemsSheet } from './PaidOrderChangeItemsSheet';

const mocks = vi.hoisted(() => ({ search: vi.fn(), preview: vi.fn() }));

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('@/hooks/orders/authenticated-fetch', () => ({}));
vi.mock('@/lib/api-base-url', () => ({ BASE_URL: 'https://test.invalid' }));
vi.mock('@/utils/uuid', () => ({ generateUUID: () => 'fixture-key' }));
vi.mock('@/lib/paid-order-amendment-api', () => ({
  paidOrderAmendment: mocks,
}));
vi.mock('@/hooks/orders/usePaidOrderAmendmentPayment', () => ({
  usePaidOrderAmendmentPayment: () => ({
    canRecordStaffTopUp: false,
    evidenceId: '',
    paymentFields: {},
    paymentReady: true,
    receiptReference: '',
    selectEvidence: vi.fn(),
    selectStaffMethod: vi.fn(),
    setReceiptReference: vi.fn(),
    staffMethod: null,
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

it('disables customer agreement when a previously loaded preview becomes stale', async () => {
  mocks.search.mockResolvedValue([
    { id: 'replacement-1', kind: 'variant', label: 'New phone' },
  ]);
  mocks.preview.mockResolvedValue({
    previewId: 'preview-1',
    beforeLine: { name: 'Old phone', unitPriceMinor: 10000, quantity: 1 },
    afterLine: { name: 'New phone', unitPriceMinor: 12000, quantity: 1 },
    beforeTotalMinor: 10000,
    afterTotalMinor: 12000,
    adjustmentMinor: 0,
  });
  const amendment = {
    canStart: true,
    workspaceFresh: true,
    canRefund: true,
    pending: null,
    pendingUnreadable: false,
  } as never;
  const props = {
    orderId: 'order-1',
    items: [{ id: 'line-1', name: 'Old phone' }],
    formatPrice: String,
    amendment,
    onClose: vi.fn(),
  };
  const { rerender } = render(<PaidOrderChangeItemsSheet {...props} />);

  fireEvent.change(
    screen.getByRole('textbox', { name: 'Find a replacement' }),
    {
      target: { value: 'phone' },
    }
  );
  fireEvent.click(screen.getByRole('button', { name: 'Search catalog' }));
  fireEvent.click(await screen.findByRole('button', { name: 'New phone' }));
  await waitFor(() => expect(screen.getByText('Same price')).toBeVisible());

  (amendment as { workspaceFresh: boolean }).workspaceFresh = false;
  rerender(<PaidOrderChangeItemsSheet {...props} />);

  expect(
    screen.getByRole('button', { name: 'Customer agreed' })
  ).toBeDisabled();
});
