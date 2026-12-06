import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { requestAmendment } from './order-amendment-client';
import { OrderAmendmentDialog } from './order-amendment-dialog';

vi.mock('./order-amendment-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./order-amendment-client')>()),
  requestAmendment: vi.fn(),
}));

it.each([
  [1_000, 'Payment received', 'bank_transfer', 'Bank transfer reference', true],
  [-1_000, 'Refund sent', 'pos', 'POS receipt reference', true],
  [-1_000, 'Refund sent', 'pos', 'POS receipt reference', false],
])('requires an authorized recording for a signed difference of %s', async (adjustmentMinor, label, method, referenceLabel, canRefund) => {
  const request = vi.mocked(requestAmendment);
  request.mockReset();
  const path = '/api/orders/synthetic/amendments';
  const replacementId = '22222222-2222-4222-8222-222222222222';
  const previewId = '33333333-3333-4333-8333-333333333333';
  request.mockResolvedValueOnce([
    { id: replacementId, kind: 'product', label: 'Replacement' },
  ]);
  request.mockResolvedValueOnce({
    previewId,
    expiresAt: '2026-11-22T09:30:00Z',
    beforeLine: { name: 'Original', unitPriceMinor: 500_000, quantity: 1 },
    afterLine: {
      name: 'Replacement',
      unitPriceMinor: 500_000 + adjustmentMinor,
      quantity: 1,
    },
    beforeTotalMinor: 500_000,
    afterTotalMinor: 500_000 + adjustmentMinor,
    adjustmentMinor,
    canRecordMerchantDelta: true,
  });
  request.mockResolvedValueOnce({ amendmentId: previewId });
  const onConfirmed = vi.fn();
  render(
    <OrderAmendmentDialog
      path={path}
      items={[{ id: 'original', name: 'Original', quantity: 1, price: 5000 }]}
      currency="NGN"
      canRefund={canRefund}
      onClose={vi.fn()}
      onConfirmed={onConfirmed}
      onConflict={vi.fn()}
      resolveConfirmation={vi.fn()}
    />
  );

  fireEvent.change(screen.getByLabelText('Find a replacement'), {
    target: { value: 'phone' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  fireEvent.change(await screen.findByLabelText('Replacement'), {
    target: { value: replacementId },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Preview change' }));
  fireEvent.change(await screen.findByLabelText('Reason'), {
    target: { value: 'Swap' },
  });
  fireEvent.click(screen.getByRole('checkbox'));
  const confirm = screen.getByRole('button', { name: 'Confirm change' });
  expect(confirm).toBeDisabled();

  if (!canRefund) {
    expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('refund permission');
    expect(request).toHaveBeenCalledTimes(2);
    return;
  }
  const methodSelect = screen.getByLabelText(label);
  fireEvent.change(methodSelect, { target: { value: 'cash' } });
  expect(confirm).toBeEnabled();
  fireEvent.change(methodSelect, { target: { value: method } });
  expect(confirm).toBeDisabled();
  const referenceInput = screen.getByLabelText(referenceLabel);
  fireEvent.change(referenceInput, { target: { value: 'bad ref' } });
  expect(confirm).toBeDisabled();
  fireEvent.change(referenceInput, { target: { value: ' REF-123456 ' } });
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
  await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
  expect(request).toHaveBeenLastCalledWith(path, {
    previewId,
    customerAgreed: true,
    reason: 'Swap',
    idempotencyKey: expect.any(String),
    recordedDelta: { method, receiptReference: 'REF-123456' },
  });
});

it('requires a searchable query and lets staff leave before confirmation', () => {
  const onClose = vi.fn();
  render(
    <OrderAmendmentDialog
      path="/api/orders/synthetic/amendments"
      items={[{ id: 'original', name: 'Original', quantity: 1, price: 5000 }]}
      currency="NGN"
      canRefund
      onClose={onClose}
      onConfirmed={vi.fn()}
      onConflict={vi.fn()}
      resolveConfirmation={vi.fn()}
    />
  );

  expect(
    screen.getByRole('heading', { name: 'Change items' })
  ).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Find a replacement'), {
    target: { value: 'phone' },
  });
  expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled();
  fireEvent.click(screen.getByText('Close', { selector: 'button' }));
  expect(onClose).toHaveBeenCalledOnce();
});
