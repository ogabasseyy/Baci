import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  OXYGEN_TEST_ORDER_ID as id,
  mockOxygenOrderReads,
  resetOxygenCheckoutMocks,
} from './OxygenStorefrontCheckout.test-support';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  select: vi.fn(),
  one: vi.fn(),
  eq: vi.fn(),
  from: vi.fn(),
  walletLedger: vi.fn(),
  savingsLedger: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mocks.auth },
    from: mocks.from,
  }),
}));
vi.mock('@/lib/payments/oxygen/customer-prefill', () => ({
  readOxygenCustomerPrefill: async () => ({
    first_name: 'Saved',
    last_name: 'Profile',
  }),
}));
vi.mock('@/components/storefront/ogabassey/pages/checkout-page', () => ({
  CheckoutPage: ({
    oxygenStep,
    oxygenSummary,
  }: {
    oxygenStep: React.ReactNode;
    oxygenSummary: React.ReactNode;
  }) => (
    <main>
      {oxygenStep}
      {oxygenSummary}
    </main>
  ),
}));
vi.mock('./OxygenRecoverySignIn', () => ({
  OxygenRecoverySignIn: () => <p>Sign in to resume</p>,
}));
vi.mock('./OxygenProviderFlow', () => ({
  OxygenProviderFlow: ({
    orderId,
    prefill,
    productAmount,
  }: {
    orderId: string;
    productAmount?: number;
    prefill?: { first_name?: string };
  }) => (
    <p>
      Verify {orderId} for {prefill?.first_name}
      <span>Plan amount: {productAmount}</span>
    </p>
  ),
}));

import { OxygenStorefrontCheckout } from './OxygenStorefrontCheckout';

beforeEach(() => {
  resetOxygenCheckoutMocks(mocks);
});

it('passes net payable amount after store credit to OxygenApplicationDialog', async () => {
  mockOxygenOrderReads(mocks, {
    amount_paid: 150000,
    wallet_amount_used: 150000,
  });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  expect(
    await screen.findByText('Plan amount: 250000', {}, { timeout: 10000 })
  ).toBeVisible();
});

it('renders zero due summary without Oxygen financing when store credit reduces unpaid net payable to zero', async () => {
  mockOxygenOrderReads(mocks, {
    payment_status: 'unpaid',
    amount_paid: 400000,
    wallet_amount_used: 400000,
  });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  expect(screen.queryByText(/Plan amount:/i)).toBeNull();
  expect(screen.getByText(/fully covered by store credit/i)).toBeVisible();
  expect(screen.getByText('Amount due').parentElement).toHaveTextContent(
    '₦0.00'
  );
});

it('does not treat settled gateway amount_paid as store credit for paid or bnpl_approved orders', async () => {
  mockOxygenOrderReads(mocks, {
    payment_status: 'bnpl_approved',
    amount_paid: 400000,
    wallet_amount_used: 150000,
  });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  const summary = screen.getByRole('region', { name: 'Saved order summary' });
  expect(summary).toHaveTextContent('-₦150,000.00');
  expect(summary).toHaveTextContent('₦250,000.00');
  expect(screen.queryByText(/Plan amount:/i)).toBeNull();
  expect(screen.getByText(/already been completed/i)).toBeVisible();
});

it('does not render OxygenApplicationDialog for already-settled paid orders with partial store credit', async () => {
  mocks.walletLedger.mockResolvedValueOnce({
    data: [
      {
        amount: 100000,
        source_type: 'order_redemption',
        type: 'redemption',
        status: 'completed',
      },
    ],
    error: null,
  });
  mockOxygenOrderReads(mocks, {
    payment_status: 'paid',
    amount_paid: 400000,
    wallet_amount_used: 100000,
  });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  expect(screen.queryByText(/Plan amount:/i)).toBeNull();
  expect(screen.getByText(/already been completed/i)).toBeVisible();
});
