import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OrderAmendmentRecordedDelta } from './order-amendment-recorded-delta';

it.each([
  [false, 'Payment received', 'Bank transfer reference', 'bank_transfer'],
  [true, 'Refund sent', 'POS receipt reference', 'pos'],
])('renders the right controls for recorded refund=%s', (isRefund, label, referenceLabel, method) => {
  const onMethodChange = vi.fn();
  const onReceiptReferenceChange = vi.fn();
  const props = {
    isRefund,
    amount: '₦5,000',
    method: 'cash',
    onMethodChange,
    receiptReference: '',
    onReceiptReferenceChange,
  };
  const { rerender } = render(<OrderAmendmentRecordedDelta {...props} />);

  expect(
    screen.getByText(
      isRefund
        ? 'Record the ₦5,000 refund sent to the customer.'
        : 'Record the ₦5,000 payment received from the customer.'
    )
  ).toBeInTheDocument();
  expect(screen.queryByLabelText(referenceLabel)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(label), { target: { value: method } });
  expect(onMethodChange).toHaveBeenCalledWith(method);
  rerender(<OrderAmendmentRecordedDelta {...props} method={method} />);
  fireEvent.change(screen.getByLabelText(referenceLabel), {
    target: { value: 'REF-234567' },
  });
  expect(onReceiptReferenceChange).toHaveBeenCalledWith('REF-234567');
});
