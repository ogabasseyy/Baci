import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DeferredCryptoPaymentModal } from './DeferredCryptoPaymentModal';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const baseData = {
  address: 'T7WHdR7vj4i3L4575w8V5hV8tKf9w2Q3xY',
  chain: 'TRX' as const,
  currency: 'USDT' as const,
  amount: 1250,
  confirmation_time: '10 minutes',
  orderId: 'test-order',
  reference: 'test-reference',
  sessionId: 'test-session',
  paymentId: 'test-payment',
};

it('loads the deferred crypto payment modal and forwards close confirmation', async () => {
  const onClose = vi.fn();
  const confirmMock = vi.fn().mockReturnValue(true);
  vi.stubGlobal('confirm', confirmMock);

  render(
    <DeferredCryptoPaymentModal
      data={baseData}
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

it('routes error-fallback dismissal through onCloseConfirm when the modal chunk rejects', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.resetModules();
  vi.doMock('./CryptoPaymentModal', () => {
    throw new Error('Chunk load failed');
  });
  const { DeferredCryptoPaymentModal: FreshModal } = await import(
    './DeferredCryptoPaymentModal'
  );
  const onClose = vi.fn();
  const onCloseConfirm = vi.fn();

  render(
    <FreshModal
      data={baseData}
      verificationStatus="idle"
      isVerifying={false}
      copiedText={null}
      onVerify={vi.fn()}
      onCopyToClipboard={vi.fn()}
      onClose={onClose}
      onCloseConfirm={onCloseConfirm}
    />
  );

  expect(
    await screen.findByRole('dialog', {
      name: 'Unable to load crypto payment details',
    })
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));

  expect(onCloseConfirm).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});
