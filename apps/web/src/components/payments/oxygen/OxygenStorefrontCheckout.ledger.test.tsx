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

it('falls back to wallet and savings ledger rows when order credit columns are zero', async () => {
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
  mocks.savingsLedger.mockResolvedValueOnce({
    data: [{ amount: 50000, metadata: {} }],
    error: null,
  });
  mockOxygenOrderReads(mocks, {
    payment_status: 'unpaid',
    amount_paid: 100000,
    wallet_amount_used: 100000,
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
  expect(
    await screen.findByText('Plan amount: 250000', {}, { timeout: 10000 })
  ).toBeVisible();
});

it('subtracts device savings ledger credit on settled bnpl_approved orders', async () => {
  mocks.savingsLedger.mockResolvedValueOnce({
    data: [{ amount: 150000 }],
    error: null,
  });
  mockOxygenOrderReads(mocks, {
    payment_status: 'bnpl_approved',
    amount_paid: 400000,
    wallet_amount_used: 0,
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

it('renders zero due summary without financing for a pending Oxygen order covered 100% by store credit', async () => {
  mockOxygenOrderReads(mocks, {
    payment_status: 'pending',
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

it('ignores reversed or non-completed wallet/savings ledger rows on Oxygen resume', async () => {
  mocks.walletLedger.mockResolvedValueOnce({
    data: [
      {
        amount: 100000,
        source_type: 'order_redemption',
        type: 'redemption',
        status: 'completed',
      },
      {
        amount: 50000,
        source_type: 'order_redemption',
        type: 'redemption',
        status: 'pending',
      },
      {
        amount: 100000,
        source_type: 'order_reversal',
        type: 'credit',
        status: 'completed',
      },
    ],
    error: null,
  });
  mocks.savingsLedger.mockResolvedValueOnce({
    data: [
      {
        amount: 50000,
        metadata: { reversed_at: '2026-11-25T10:00:00Z' },
      },
    ],
    error: null,
  });
  mockOxygenOrderReads(mocks, {
    payment_status: 'unpaid',
    amount_paid: 100000,
    wallet_amount_used: 100000,
  });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  expect(
    await screen.findByText('Plan amount: 400000', {}, { timeout: 10000 })
  ).toBeVisible();
});
