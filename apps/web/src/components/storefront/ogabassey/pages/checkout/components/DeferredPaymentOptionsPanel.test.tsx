import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DeferredPaymentOptionsPanel } from './DeferredPaymentOptionsPanel';

it('loads the deferred payment options panel and renders pay-in-full choices', async () => {
  render(
    <DeferredPaymentOptionsPanel
      paymentTab="full"
      setPaymentTab={vi.fn()}
      paymentMethod=""
      setPaymentMethod={vi.fn()}
      paystackCheckoutAvailable={true}
      korapayCheckoutAvailable={false}
      bankTransferCheckoutAvailable={false}
      featureSettings={undefined}
      klumpEligible={false}
      creditDirectEligible={false}
      hasInstallmentOptions={false}
      currency="NGN"
      redvaultAvailable={false}
      redvaultStatus="idle"
      redvaultSummary={null}
    />
  );

  expect(
    await screen.findByText('Pay with Card', {}, { timeout: 10000 })
  ).toBeVisible();
});
