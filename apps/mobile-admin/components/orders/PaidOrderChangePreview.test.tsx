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
  TextInput: ({ accessibilityLabel }: { accessibilityLabel: string }) => (
    <input aria-label={accessibilityLabel} />
  ),
}));

it('shows the quoted increase and keeps receipt entry tied to the POS choice', () => {
  const selectMethod = vi.fn();
  const props: Parameters<typeof PaidOrderChangePreview>[0] = {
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
      selectMethod,
      receiptReference: '',
      setReceiptReference: vi.fn(),
    },
  };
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
  expect(selectMethod).toHaveBeenCalledExactlyOnceWith('pos');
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
