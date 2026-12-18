import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DeferredDvaModal } from './DeferredDvaModal';

afterEach(() => {
  vi.restoreAllMocks();
});

const baseDvaData = {
  account_number: '1234567890',
  account_name: 'Ada Buyer',
  bank_name: 'Test Bank',
  bank_code: '001',
  amount: 5000,
  reference: 'legacy-dva-reference',
};

it('loads the deferred DVA modal and wires transfer confirmation', async () => {
  const onClose = vi.fn();
  const onConfirmTransfer = vi.fn();

  render(
    <DeferredDvaModal
      data={baseDvaData}
      copiedText={null}
      onCopyToClipboard={vi.fn()}
      onClose={onClose}
      formatCurrency={(amount) => `₦${amount.toLocaleString()}`}
      isVerifying={false}
      onConfirmTransfer={onConfirmTransfer}
    />
  );

  fireEvent.click(
    await screen.findByRole(
      'button',
      { name: 'Confirm Transfer Sent' },
      { timeout: 3000 }
    )
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Close and check later' })
  );

  expect(onConfirmTransfer).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});

it('shows recovery dialog on chunk failure, calls onClose on Close, and recovers on retry', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.resetModules();
  let shouldFail = true;
  vi.doMock('./DvaModal', async () => {
    if (shouldFail) throw new Error('DVA chunk offline');
    return await vi.importActual<typeof import('./DvaModal')>('./DvaModal');
  });
  const { DeferredDvaModal: FreshDvaModal } = await import(
    './DeferredDvaModal'
  );
  const onClose = vi.fn();

  render(
    <FreshDvaModal
      data={baseDvaData}
      copiedText={null}
      onCopyToClipboard={vi.fn()}
      onClose={onClose}
      formatCurrency={(amount) => `₦${amount.toLocaleString()}`}
      isVerifying={false}
      onConfirmTransfer={vi.fn()}
    />
  );

  expect(
    await screen.findByRole('dialog', {
      name: 'Unable to load bank transfer details',
    })
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalledOnce();

  shouldFail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(
    await screen.findByRole(
      'button',
      { name: 'Confirm Transfer Sent' },
      { timeout: 5000 }
    )
  ).toBeInTheDocument();
});
