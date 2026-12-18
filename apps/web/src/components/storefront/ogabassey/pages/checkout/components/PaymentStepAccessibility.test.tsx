import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PaymentStep } from './PaymentStep';

const defaultProps = {
  currentStep: 'payment' as const,
  focusOnActivate: true,
  completedSteps: { contact: true, delivery: true },
  paymentTab: 'full' as const,
  setPaymentTab: vi.fn(),
  paymentMethod: '' as const,
  setPaymentMethod: vi.fn(),
  isProcessing: false,
  isPayForMeValid: true,
  isDeliveryValid: true,
  payForMeDetails: { name: '', contact: '', note: '' },
  setPayForMeDetails: vi.fn(),
  dva: { isInitializingDva: false },
  newsletterOptIn: false,
  setNewsletterOptIn: vi.fn(),
  handlePlaceOrder: vi.fn(),
  setCurrentStep: vi.fn(),
  merchant: { paystack_subaccount_code: 'ACCT_123' },
  user: null,
  remainingAmount: 10000,
  orderAmount: 10000,
  redvaultAvailable: false,
  redvaultStatus: 'idle' as const,
  redvaultSummary: null,
  redvaultOrderReady: false,
};

it('keeps collapsed payment controls out of the accessibility tree and focuses the opened step', async () => {
  const { rerender } = render(
    <PaymentStep {...defaultProps} currentStep="contact" />
  );
  expect(
    screen.queryByRole('radio', { name: /paystack/i })
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Payment Method' })
  ).toHaveAttribute('aria-expanded', 'false');
  rerender(<PaymentStep {...defaultProps} currentStep="payment" />);
  expect(
    await screen.findByRole('radio', { name: /paystack/i }, { timeout: 5000 })
  ).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Payment Method' })).toHaveFocus();
});

it('prevents placement when restored delivery validation fails', () => {
  render(
    <PaymentStep
      {...defaultProps}
      paymentMethod="paystack"
      isDeliveryValid={false}
    />
  );
  const placeOrder = screen.getByRole('button', { name: /place order/i });
  expect(placeOrder).toBeDisabled();
  fireEvent.click(placeOrder);
  expect(defaultProps.handlePlaceOrder).not.toHaveBeenCalled();

  const newsletter = screen.getByRole('checkbox', {
    name: /email me with exclusive offers/i,
  });
  expect(newsletter).toHaveAttribute('id', 'newsletter-mobile-opt-in');
  expect(newsletter).toHaveAttribute('name', 'newsletterOptIn');
});
