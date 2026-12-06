import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DeferredCryptoPaymentModal } from './DeferredCryptoPaymentModal';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('loads the deferred crypto payment modal and forwards close confirmation', async () => {
  const onClose = vi.fn();
  const confirmMock = vi.fn().mockReturnValue(true);
  vi.stubGlobal('confirm', confirmMock);

  render(
    <DeferredCryptoPaymentModal
      data={{
        address: 'T7WHdR7vj4i3L4575w8V5hV8tKf9w2Q3xY',
        chain: 'TRX',
        currency: 'USDT',
        amount: 1250,
        confirmation_time: '10 minutes',
        orderId: 'test-order',
        reference: 'test-reference',
        sessionId: 'test-session',
        paymentId: 'test-payment',
      }}
      verificationStatus="idle"
      isVerifying={false}
      copiedText={null}
      onVerify={vi.fn()}
      onCopyToClipboard={vi.fn()}
      onClose={onClose}
      onCloseConfirm={() => {
        if (confirmMock()) onClose();
      }}
    />
  );

  fireEvent.click(
    await screen.findByRole(
      'button',
      { name: 'Close and check order status later' },
      { timeout: 3000 }
    )
  );

  expect(confirmMock).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});
