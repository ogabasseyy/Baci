import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DeferredWalletTransferConsentDialog } from './DeferredWalletTransferConsentDialog';

it('loads the deferred dialog and preserves its dismissal action', async () => {
  const onClose = vi.fn();
  render(<DeferredWalletTransferConsentDialog merchantName="Test Store" onAccept={vi.fn()} onDecline={onClose} />);

  expect(await screen.findByRole('button', { name: /create my account/i })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /not now/i }));

  expect(onClose).toHaveBeenCalledTimes(1);
});

it('recovers via Try again and wires onDecline when consent dialog chunk loading rejects', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.resetModules();
  let shouldFail = true;
  vi.doMock('./WalletTransferConsentDialog', () => {
    if (shouldFail) throw new Error('Consent chunk failed');
    return {
      WalletTransferConsentDialog: () => (
        <button type="button">Create my account</button>
      ),
    };
  });

  const { DeferredWalletTransferConsentDialog: FreshConsent } = await import(
    './DeferredWalletTransferConsentDialog'
  );
  const onDecline = vi.fn();
  render(
    <FreshConsent
      merchantName="Test Store"
      onAccept={vi.fn()}
      onDecline={onDecline}
    />
  );

  expect(
    await screen.findByRole('dialog', {
      name: 'Unable to load account consent dialog',
    })
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onDecline).toHaveBeenCalledTimes(1);

  shouldFail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(
    await screen.findByRole('button', { name: /create my account/i })
  ).toBeInTheDocument();
  vi.doUnmock('./WalletTransferConsentDialog');
});
