import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DeferredPaymentOptionsPanel } from './DeferredPaymentOptionsPanel';

afterEach(() => {
  vi.restoreAllMocks();
});

const baseProps = {
  paymentTab: 'full' as const,
  setPaymentTab: vi.fn(),
  paymentMethod: '' as const,
  setPaymentMethod: vi.fn(),
  paystackCheckoutAvailable: true,
  korapayCheckoutAvailable: false,
  bankTransferCheckoutAvailable: false,
  featureSettings: undefined,
  klumpEligible: false,
  creditDirectEligible: false,
  hasInstallmentOptions: false,
  currency: 'NGN' as const,
  redvaultAvailable: false,
  redvaultStatus: 'idle' as const,
  redvaultSummary: null,
};

it('loads the deferred payment options panel and renders pay-in-full choices', async () => {
  render(<DeferredPaymentOptionsPanel {...baseProps} />);

  expect(
    await screen.findByText('Pay with Card', {}, { timeout: 10000 })
  ).toBeVisible();
});

it('shows inline error recovery on chunk failure and loads payment options on retry', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.resetModules();
  let shouldFail = true;
  vi.doMock('./PaymentOptionsPanel', async () => {
    if (shouldFail) throw new Error('Payment options chunk failed');
    return await vi.importActual<typeof import('./PaymentOptionsPanel')>(
      './PaymentOptionsPanel'
    );
  });
  const { DeferredPaymentOptionsPanel: FreshPanel } = await import(
    './DeferredPaymentOptionsPanel'
  );

  render(<FreshPanel {...baseProps} />);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Unable to load payment options'
  );

  shouldFail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(
    await screen.findByText('Pay with Card', {}, { timeout: 10000 })
  ).toBeVisible();
});
