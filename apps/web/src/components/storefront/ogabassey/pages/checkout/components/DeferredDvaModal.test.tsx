import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DeferredDvaModal } from './DeferredDvaModal';

it('loads the deferred DVA modal and wires transfer confirmation', async () => {
  const onClose = vi.fn();
  const onConfirmTransfer = vi.fn();

  render(
    <DeferredDvaModal
      data={{
        account_number: '1234567890',
        account_name: 'Ada Buyer',
        bank_name: 'Test Bank',
        bank_code: '001',
        amount: 5000,
        reference: 'legacy-dva-reference',
      }}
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
  fireEvent.click(screen.getByRole('button', { name: 'Close and check later' }));

  expect(onConfirmTransfer).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});
