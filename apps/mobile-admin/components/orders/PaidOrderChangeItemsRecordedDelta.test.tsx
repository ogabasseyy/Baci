import '@testing-library/jest-dom/vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { id, mocks, showButton } from './PaidOrderChangeItems.test-support';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.workspace.mockReturnValue({
    canStart: true,
    workspaceFresh: true,
    canRefund: true,
    confirm: mocks.confirm,
  });
  mocks.search.mockResolvedValue([
    { id, kind: 'variant', label: 'Replacement phone' },
  ]);
  mocks.confirm.mockResolvedValue('confirmed');
});

async function selectReplacement(adjustmentMinor: number) {
  mocks.preview.mockResolvedValue({
    previewId: id,
    beforeLine: { name: 'Original phone', unitPriceMinor: 100000, quantity: 1 },
    afterLine: {
      name: 'Replacement phone',
      unitPriceMinor: 100000 + adjustmentMinor,
      quantity: 1,
    },
    beforeTotalMinor: 100000,
    afterTotalMinor: 100000 + adjustmentMinor,
    adjustmentMinor,
    canRecordMerchantDelta: true,
  });
  showButton();
  fireEvent.click(screen.getByRole('button', { name: 'Change items' }));
  const replacement = await screen.findByRole('button', {
    name: 'Replacement phone',
  });
  await act(async () => fireEvent.click(replacement));
  if (adjustmentMinor > 0) {
    fireEvent.click(
      await screen.findByRole('button', { name: /Continue to payment/ })
    );
  }
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Reason for the change' }),
    { target: { value: 'Customer requested a replacement' } }
  );
  fireEvent.click(screen.getByRole('button', { name: 'Customer agreed' }));
}

it.each([
  {
    amount: 20000,
    heading: 'How did the customer pay?',
    action: 'Record payment and confirm change',
    option: 'Bank transfer',
    referenceField: 'Bank transfer reference',
    recordedDelta: { method: 'bank_transfer', receiptReference: 'REF-123456' },
  },
  {
    amount: -20000,
    heading: 'How did you refund the customer?',
    action: 'Record refund and confirm change',
    option: 'POS',
    referenceField: 'POS receipt reference',
    recordedDelta: { method: 'pos', receiptReference: 'REF-123456' },
  },
  {
    amount: -20000,
    heading: 'How did you refund the customer?',
    action: 'Record refund and confirm change',
    option: 'Cash',
    referenceField: undefined,
    recordedDelta: { method: 'cash' },
  },
])('records $option against the quoted difference of $amount', async (test) => {
  await selectReplacement(test.amount);
  expect(screen.getByText(test.heading)).toBeVisible();
  const confirm = screen.getByRole('button', { name: test.action });
  expect(confirm).toBeDisabled();
  fireEvent.click(
    screen.getByRole('button', { name: 'Choose payment method' })
  );
  fireEvent.click(screen.getByRole('button', { name: test.option }));
  if (test.referenceField) {
    const reference = screen.getByRole('textbox', {
      name: test.referenceField,
    });
    fireEvent.change(reference, { target: { value: '!invalid123' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(reference, { target: { value: ' REF-123456 ' } });
  }
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith({
      previewId: id,
      idempotencyKey: id,
      reason: 'Customer requested a replacement',
      customerAgreed: true,
      recordedDelta: test.recordedDelta,
    })
  );
});

it('confirms an equal-priced replacement without collecting a method', async () => {
  await selectReplacement(0);
  expect(
    screen.queryByRole('button', { name: 'Choose payment method' })
  ).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }));
  await waitFor(() =>
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith({
      previewId: id,
      idempotencyKey: id,
      reason: 'Customer requested a replacement',
      customerAgreed: true,
    })
  );
});

it('blocks the merchant-recorded refund for staff without refund permission', async () => {
  mocks.workspace.mockReturnValue({
    canStart: true,
    workspaceFresh: true,
    canRefund: false,
    confirm: mocks.confirm,
  });
  await selectReplacement(-20000);
  expect(
    screen.getByText('A staff member with refund permission must confirm.')
  ).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Choose payment method' })
  ).toBeNull();
  const confirm = screen.getByRole('button', {
    name: 'Record refund and confirm change',
  });
  expect(confirm).toBeDisabled();
  fireEvent.click(confirm);
  expect(mocks.confirm).not.toHaveBeenCalled();
});
