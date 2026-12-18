import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { PaidOrderChangePreview } from './PaidOrderChangePreview';

vi.mock('@react-native-vector-icons/ionicons', () => ({ default: () => null }));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('react-native', () => ({
  Pressable: ({
    accessibilityLabel,
    children,
    disabled,
    onPress,
  }: {
    accessibilityLabel?: string;
    children: ReactNode;
    disabled: boolean;
    onPress: () => void;
  }) => (
    <button
      aria-label={accessibilityLabel}
      type="button"
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  ),
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  TextInput: ({
    accessibilityLabel,
    value,
  }: {
    accessibilityLabel: string;
    value: string;
  }) => <input aria-label={accessibilityLabel} value={value} readOnly />,
}));

function previewProps(): Parameters<typeof PaidOrderChangePreview>[0] {
  return {
    preview: {
      previewId: 'preview',
      beforeLine: {
        name: 'Tecno Pop 10',
        unitPriceMinor: 100000,
        quantity: 1,
      },
      afterLine: {
        name: 'Tecno Pop 20',
        unitPriceMinor: 120000,
        quantity: 1,
      },
      beforeTotalMinor: 12986750,
      afterTotalMinor: 14986750,
      adjustmentMinor: 2000000,
      canRecordStaffTopUp: true,
    },
    formatPrice: (amount) => `₦${amount.toFixed(2)}`,
    inputStyle: {},
    busy: false,
    canRefund: false,
    evidence: { id: '', select: vi.fn() },
    staffPayment: {
      method: null,
      selectMethod: vi.fn(),
      receiptReference: '',
      setReceiptReference: vi.fn(),
    },
  };
}

it('shows the quoted increase and keeps receipt entry tied to the POS choice', () => {
  const props = previewProps();
  const { rerender } = render(<PaidOrderChangePreview {...props} />);
  expect(screen.getByText('Original item')).toBeTruthy();
  expect(screen.getByText('Replacement')).toBeTruthy();
  for (const value of [
    'Tecno Pop 10 × 1',
    'Tecno Pop 20 × 1',
    '₦1000.00',
    '₦1200.00',
    'Extra payment ₦20000.00',
  ]) {
    expect(screen.getByText(value)).toBeTruthy();
  }
  expect(
    screen.queryByRole('textbox', { name: 'POS receipt reference' })
  ).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /payment method/i }));
  fireEvent.click(screen.getByRole('button', { name: 'POS' }));
  expect(props.staffPayment.selectMethod).toHaveBeenCalledExactlyOnceWith(
    'pos'
  );
  rerender(
    <PaidOrderChangePreview
      {...props}
      staffPayment={{ ...props.staffPayment, method: 'pos' }}
    />
  );
  expect(
    screen.getByRole('textbox', { name: 'POS receipt reference' })
  ).toBeTruthy();
  expect(
    screen.getByText(
      'Start with a letter or number; use 8–100 total characters from letters, numbers, _, ., /, :, or -.'
    )
  ).toBeTruthy();
  rerender(
    <PaidOrderChangePreview
      {...props}
      preview={{ ...props.preview, canRecordStaffTopUp: false }}
    />
  );
  expect(
    screen.getByText(
      'Balance due ₦20000.00. Fulfillment will be held until the extra payment is recorded.'
    )
  ).toBeTruthy();
  rerender(
    <PaidOrderChangePreview
      {...props}
      preview={{
        ...props.preview,
        canRecordStaffTopUp: false,
        bankEvidence: [],
      }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: /payment method/i }));
  fireEvent.click(screen.getByRole('button', { name: 'Bank transfer' }));
  expect(
    screen.getByText(
      /Finance must verify the incoming payment before this change can be confirmed/
    )
  ).toBeTruthy();
});

it('explains why a pasted bank reference is too long without trimming it', () => {
  const props = previewProps();
  props.preview.canRecordMerchantDelta = true;
  props.staffPayment.method = 'bank_transfer';
  props.staffPayment.receiptReference = 'A'.repeat(101);
  render(<PaidOrderChangePreview {...props} />);
  fireEvent.click(screen.getByRole('button', { name: /payment method/i }));
  fireEvent.click(screen.getByRole('button', { name: 'Bank transfer' }));

  const reference = screen.getByRole('textbox', {
    name: 'Bank transfer reference',
  }) as HTMLInputElement;
  expect(reference.value).toBe(props.staffPayment.receiptReference);
  expect(
    screen.getByText('The reference must be 100 characters or fewer.')
  ).toBeTruthy();
});

it.each([
  ['cash', 'Cash'],
  ['pos', 'POS'],
] as const)('can return to manual %s after matching a payment', (method, label) => {
  const props = previewProps();
  const matchedPayment = {
    id: 'matching-payment',
    amountMinor: 2000000,
    occurredAt: '2026-12-03T12:00:00Z',
    method,
  };
  props.preview.bankEvidence = [matchedPayment];
  const { rerender } = render(<PaidOrderChangePreview {...props} />);

  const choose = () => {
    fireEvent.click(screen.getByRole('button', { name: /payment method/i }));
    fireEvent.click(screen.getByRole('button', { name: label }));
  };
  choose();
  const manualProps = {
    ...props.staffPayment,
    method,
    receiptReference: 'receipt-123',
  };
  rerender(<PaidOrderChangePreview {...props} staffPayment={manualProps} />);
  choose();
  expect(props.staffPayment.selectMethod).toHaveBeenCalledExactlyOnceWith(
    method
  );

  fireEvent.click(screen.getByRole('button', { name: /matching-payment/ }));
  expect(props.evidence.select).toHaveBeenCalledExactlyOnceWith(
    matchedPayment.id
  );
  rerender(
    <PaidOrderChangePreview
      {...props}
      evidence={{ ...props.evidence, id: matchedPayment.id }}
    />
  );
  choose();
  expect(props.staffPayment.selectMethod).toHaveBeenCalledTimes(2);
  expect(props.staffPayment.selectMethod).toHaveBeenLastCalledWith(method);
});
