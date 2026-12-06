import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const paystackInitMock = vi.fn();
const korapayInitMock = vi.fn();
vi.mock('@/lib/paystack', () => ({
  isPaystackConfigured: () => true,
  calculatePlatformFee: (amountKobo: number) => ({
    platformFee: Math.min(Math.round(amountKobo * 0.02), 205000),
    merchantAmount:
      amountKobo - Math.min(Math.round(amountKobo * 0.02), 205000),
  }),
  initializeTransaction: (...args: unknown[]) => paystackInitMock(...args),
}));
vi.mock('@/lib/korapay', () => ({
  calculatePlatformFee: (amount: number) => ({
    platformFee: Math.round(amount * 0.02),
    merchantAmount: amount - Math.round(amount * 0.02),
  }),
  initializePayment: (...args: unknown[]) => korapayInitMock(...args),
}));

import {
  buildPayForMeCallbackUrl,
  initializePayForMeKorapay,
  initializePayForMePaystack,
  type PayForMePaymentContext,
} from './pay-for-me-gateway-init';

const VALID_TOKEN = 'pfm_0123456789abcdef0123456789abcdef';

const baseContext: PayForMePaymentContext = {
  order_id: 'ord-1',
  order_number: 'ORD-1001',
  merchant_id: 'mer-1',
  merchant_slug: 'ogabassey',
  merchant_business_name: 'Ogabassey',
  paystack_subaccount_code: 'ACCT_123',
  currency: 'NGN',
  outstanding_balance: 150000,
  retained_shipping_kobo: 500000,
  payment_status: 'unpaid',
  shipping_status: 'pending',
  payment_method: 'payforme',
  is_expired: false,
  is_cancelled: false,
  oxygen_claimed: false,
  paystack_enabled: true,
  korapay_enabled: true,
  wallet_paystack_dva_enabled: true,
  juicyway_enabled: true,
  preferred_local_gateway: 'paystack',
  preferred_international_gateway: 'korapay',
  existing_dva: null,
  items: [{ name: 'iPhone 16', type: 'physical' }],
};

describe('pay-for-me-gateway-init', () => {
  it('builds custom-domain and slug callback URLs cleanly', () => {
    const customReq = new NextRequest(
      'https://ogabassey.com/api/storefront/pay-for-me/tok/initialize',
      { headers: { host: 'ogabassey.com', 'x-forwarded-proto': 'https' } }
    );
    expect(
      buildPayForMeCallbackUrl(
        customReq,
        'ogabassey',
        VALID_TOKEN,
        'BAC-1',
        'paystack'
      )
    ).toBe(
      `https://ogabassey.com/pay-for-me/${VALID_TOKEN}?reference=BAC-1&gateway=paystack`
    );
  });

  it('initializes Paystack with Apple Pay/Google Pay channels and retained shipping split', async () => {
    paystackInitMock.mockResolvedValueOnce({
      authorization_url: 'https://checkout.paystack.com/xyz',
    });

    const result = await initializePayForMePaystack({
      context: baseContext,
      input: {
        merchant_slug: 'ogabassey',
        payer_name: 'Tunde Balogun',
        payer_email: 'tunde@example.com',
        payer_phone: '+447911123456',
      },
      callbackUrl: 'https://ogabassey.com/pay-for-me/tok',
      reference: 'BAC-123',
    });

    expect(result.authorization_url).toBe('https://checkout.paystack.com/xyz');
    expect(paystackInitMock).toHaveBeenCalledWith(
      expect.objectContaining({
        channels: ['card', 'apple_pay', 'google_pay'],
        subaccount: 'ACCT_123',
        transaction_charge: 205000 + 500000,
      })
    );
  });

  it('initializes Korapay checkout URL', async () => {
    korapayInitMock.mockResolvedValueOnce({
      checkout_url: 'https://checkout.korapay.com/abc',
    });
    const result = await initializePayForMeKorapay({
      context: { ...baseContext, currency: 'USD', outstanding_balance: 100 },
      input: {
        merchant_slug: 'ogabassey',
        payer_name: 'Jane Doe',
        payer_email: 'jane@example.com',
        payer_phone: '+14155550101',
      },
      callbackUrl: 'https://ogabassey.com/pay-for-me/tok',
      notificationUrl: 'https://usebaci.com/api/payments/webhook',
      reference: 'BAC-456',
    });
    expect(result.checkout_url).toBe('https://checkout.korapay.com/abc');
  });
});
