import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { PaidOrderChangePreview } from './PaidOrderChangePreview';

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('react-native', () => ({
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
    action: (label, onClick) => (
      <button onClick={onClick} type="button">
        {label}
      </button>
    ),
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
    reason: '',
    setReason: vi.fn(),
  };
  const { rerender } = render(<PaidOrderChangePreview {...props} />);
  expect(
    screen.getByText('Original · Tecno Pop 10 × 1 · ₦1000.00')
  ).toBeTruthy();
  expect(
    screen.getByText('Revised · Tecno Pop 20 × 1 · ₦1200.00')
  ).toBeTruthy();
  expect(screen.getByText('Extra payment ₦20000.00')).toBeTruthy();
  expect(
    screen.queryByRole('textbox', { name: 'POS receipt reference' })
  ).toBeNull();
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
  expect(
    screen.getByText(
      'No matching payment has been verified. Finance must verify the incoming payment before this change can be confirmed.'
    )
  ).toBeTruthy();
});
