import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import { PayForMePageClient } from './PayForMePageClient';

vi.mock('next/image', () => ({
  default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} />,
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => ({ basePath: '' }),
}));

vi.mock('@/components/payments/oxygen/OxygenSignIn', () => ({
  OxygenSignIn: () => <div>Oxygen Sign In</div>,
}));

const sampleData: PayForMeRequestPayload = {
  token: 'pfm_0123456789abcdef0123456789abcdef',
  order_id: 'order-8822',
  order_number: 'ORD-8822',
  requester_display_name: 'Ada O.',
  payer_name: 'Tunde',
  note: 'Help me pay please',
  currency: 'NGN',
  subtotal: 120000,
  shipping_fee: 5000,
  tax_amount: 0,
  discount_amount: 0,
  gift_wrapping_fee: 0,
  total: 125000,
  amount_paid: 0,
  outstanding_balance: 125000,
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
      name: 'AirPods Pro',
      quantity: 1,
      price: 120000,
      image_url: null,
      variant_name: null,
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

describe('PayForMePageClient', () => {
  it('renders requester summary, full/installment choice, and hides receipt inputs for Oxygen', () => {
    render(
      <PayForMePageClient initialData={sampleData} initialReference={null} />
    );

    expect(
      screen.getByRole('heading', {
        name: 'Ada O. wants you to pay for their order',
      })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Your Full Name')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('radio', { name: /Pay in Installments/i })
    );
    expect(screen.queryByLabelText('Your Full Name')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Continue with Oxygen/i })
    ).toBeInTheDocument();
  });

  it('disables the submit CTA while verifying a returned gateway payment reference', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(new Promise(() => undefined))
    );
    render(
      <PayForMePageClient
        initialData={sampleData}
        initialReference="BAC-PENDING-123"
      />
    );

    const submitButton = screen.getByRole('button', {
      name: /Confirming payment/i,
    });
    expect(submitButton).toBeDisabled();
    vi.unstubAllGlobals();
  });

  it('restores pending crypto instructions on reload and keeps CTA disabled even after switching rails', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(new Promise(() => undefined))
    );
    render(
      <PayForMePageClient
        initialData={{
          ...sampleData,
          pending_crypto_payment: {
            address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
            chain: 'TRX',
            currency: 'USDT',
            crypto_amount: '82.50',
            confirmation_time: '1-3 minutes',
            reference: 'baci_crypto_reload',
          },
        }}
        initialReference={null}
      />
    );

    expect(
      screen.getByText('TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE')
    ).toBeInTheDocument();
    // Switch to Pay with Card — CTA must STILL stay disabled while crypto transfer is active.
    fireEvent.click(screen.getByText('Pay with Card'));
    const submitButton = screen.getByRole('button', {
      name: /Crypto Address Ready Above/i,
    });
    expect(submitButton).toBeDisabled();
    vi.unstubAllGlobals();
  });

  it('preselects Credit Direct installments when opened with initialMethod="credit_direct"', () => {
    render(
      <PayForMePageClient
        initialData={sampleData}
        initialReference={null}
        initialMethod="credit_direct"
      />
    );

    expect(
      screen.getByRole('button', { name: /Continue with Credit Direct/i })
    ).toBeInTheDocument();
  });

  it('renders paid, cancelled, and expired terminal states cleanly', () => {
    const first = render(
      <PayForMePageClient
        initialData={{ ...sampleData, is_paid: true }}
        initialReference={null}
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Payment Completed' })
    ).toBeInTheDocument();
    first.unmount();

    const second = render(
      <PayForMePageClient
        initialData={{ ...sampleData, is_cancelled: true }}
        initialReference={null}
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Order Cancelled' })
    ).toBeInTheDocument();
    second.unmount();

    render(
      <PayForMePageClient
        initialData={{ ...sampleData, is_expired: true }}
        initialReference={null}
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Payment Link Expired' })
    ).toBeInTheDocument();
  });

  it('keeps only Credit Direct resumable when bnpl_pending is active and hides competing rails', () => {
    render(
      <PayForMePageClient
        initialData={{
          ...sampleData,
          payment_method: 'credit_direct',
          payment_status: 'bnpl_pending',
        }}
        initialReference={null}
      />
    );

    expect(
      screen.getByRole('button', { name: /Continue with Credit Direct/i })
    ).toBeInTheDocument();
    expect(screen.queryByText(/Pay with Card/i)).not.toBeInTheDocument();
  });

  it('keeps Juicyway Crypto selectable when a pending Juicyway session is awaiting its address', () => {
    render(
      <PayForMePageClient
        initialData={{
          ...sampleData,
          has_gateway_attempt: true,
          pending_crypto_payment: null,
          has_pending_juicyway_session: true,
        }}
        initialReference={null}
      />
    );

    expect(screen.getByText(/Pay with Crypto/i)).toBeInTheDocument();
    expect(screen.queryByText(/Pay with Card/i)).not.toBeInTheDocument();
  });

  it('shows Confirming Your Payment instead of Payment Link Expired when an expired link is bnpl_pending', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(new Promise(() => undefined))
    );
    render(
      <PayForMePageClient
        initialData={{
          ...sampleData,
          is_expired: true,
          payment_method: 'credit_direct',
          payment_status: 'bnpl_pending',
        }}
        initialReference={null}
      />
    );

    expect(
      screen.getByRole('heading', { name: 'Confirming Your Payment' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Payment Link Expired' })
    ).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('keeps Oxygen selectable (and hides Credit Direct) for an Oxygen claimant in bnpl_pending', () => {
    render(
      <PayForMePageClient
        initialData={{
          ...sampleData,
          payment_method: 'oxygen',
          payment_status: 'bnpl_pending',
          oxygen_claimed: true,
          oxygen_claimed_by_me: true,
        }}
        initialReference={null}
      />
    );

    expect(
      screen.getByRole('button', { name: /Continue with Oxygen/i })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Confirming your Oxygen application/i)
    ).toBeInTheDocument();
    expect(screen.queryByText('Credit Direct')).not.toBeInTheDocument();
  });

  it('keeps issued DVA transfer details visible after link expiry instead of showing Payment Link Expired', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(new Promise(() => undefined))
    );
    render(
      <PayForMePageClient
        initialData={{
          ...sampleData,
          is_expired: true,
          virtual_account: {
            bank_name: 'Wema Bank',
            account_number: '9911223344',
            account_name: 'Ogabassey / Tunde',
            expires_at: null,
          },
        }}
        initialReference={null}
      />
    );

    expect(screen.getByText('9911223344')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Payment Link Expired' })
    ).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('hides Korapay for currencies outside Korapay supported currency set (e.g. USD)', () => {
    render(
      <PayForMePageClient
        initialData={{
          ...sampleData,
          currency: 'USD',
          capabilities: {
            ...sampleData.capabilities,
            korapay_enabled: true,
          },
        }}
        initialReference={null}
      />
    );

    expect(screen.queryByText(/Korapay/i)).not.toBeInTheDocument();
  });
});
