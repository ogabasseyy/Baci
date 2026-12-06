import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import { PayForMeOrderSummaryCard } from './PayForMeOrderSummaryCard';

const baseData: PayForMeRequestPayload = {
  token: 'pfm_0123456789abcdef0123456789abcdef',
  order_id: 'order-7012',
  order_number: 'ORD-7012',
  requester_display_name: 'Chidi N.',
  payer_name: 'Tunde',
  note: 'Please help clear this before Friday!',
  currency: 'NGN',
  subtotal: 250000,
  shipping_fee: 5000,
  tax_amount: 0,
  discount_amount: 10000,
  gift_wrapping_fee: 0,
  total: 245000,
  amount_paid: 0,
  outstanding_balance: 245000,
  retained_shipping_kobo: 0,
  payment_status: 'unpaid',
  shipping_status: 'pending',
  payment_method: 'payforme',
  is_paid: false,
  is_cancelled: false,
  is_expired: false,
  expires_at: '2026-12-20T12:00:00.000Z',
  oxygen_claimed: false,
  oxygen_claimed_by_me: false,
  has_gateway_attempt: false,
  has_local_credit: false,
  virtual_account: null,
  items: [
    {
      id: 'item-1',
      name: 'PlayStation 5 Slim',
      quantity: 1,
      price: 250000,
      image_url: null,
      variant_name: 'Digital Edition',
      condition: null,
    },
  ],
  merchant: {
    id: 'merchant-1',
    slug: 'ogabassey',
    business_name: 'Ogabassey',
    logo_url: null,
    country: 'NG',
    support_email: 'support@ogabassey.com',
    support_phone: null,
  },
  capabilities: {
    paystack_enabled: true,
    paystack_subaccount_configured: true,
    wallet_paystack_dva_enabled: true,
    korapay_enabled: true,
    juicyway_enabled: true,
    credit_direct_enabled: true,
    credit_direct_min_amount: 30000,
    credit_direct_max_amount: 1000000,
    oxygen_enabled: true,
    oxygen_available: true,
  },
};

describe('PayForMeOrderSummaryCard', () => {
  it('renders requester headline, note, items, and amount to pay', () => {
    render(<PayForMeOrderSummaryCard data={baseData} />);

    expect(
      screen.getByRole('heading', {
        name: 'Chidi N. wants you to pay for their order',
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Please help clear this before Friday!/)
    ).toBeInTheDocument();
    expect(screen.getByText('PlayStation 5 Slim')).toBeInTheDocument();
    expect(screen.getByText(/Qty 1 · Digital Edition/)).toBeInTheDocument();
    expect(screen.getByText('Amount to Pay')).toBeInTheDocument();
    expect(screen.getByText(/Payment link valid until/)).toBeInTheDocument();
  });

  it('shows Total Paid when order is settled and expired label when expired', () => {
    const { rerender } = render(
      <PayForMeOrderSummaryCard data={{ ...baseData, is_paid: true }} />
    );
    expect(screen.getByText('Total Paid')).toBeInTheDocument();
    expect(
      screen.queryByText(/Payment link valid until/)
    ).not.toBeInTheDocument();

    rerender(
      <PayForMeOrderSummaryCard data={{ ...baseData, is_expired: true }} />
    );
    expect(screen.getByText(/Payment link expired on/)).toBeInTheDocument();
  });
});
