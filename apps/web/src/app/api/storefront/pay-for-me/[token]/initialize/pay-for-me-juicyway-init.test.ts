import { describe, expect, it, vi } from 'vitest';

vi.mock(
  '@/app/api/payments/initialize/resolve-juicyway-session-amount',
  () => ({
    resolveJuicywaySessionAmount: vi.fn().mockResolvedValue({
      sessionAmount: 9500,
      conversionRate: 1580,
    }),
  })
);
vi.mock('@/lib/juicyway', () => ({
  JUICYWAY_CHAIN_SUPPORT: { USDT: ['TRX', 'ETH'], USDC: ['ETH', 'MATIC'] },
  formatPhoneToE164: (p: string) => p,
  getChainConfirmationTime: () => '2-5 minutes',
  initializePayment: vi.fn().mockResolvedValue({ id: 'jw_sess_1' }),
  capturePaymentWithCrypto: vi.fn().mockResolvedValue({
    success: true,
    data: {
      payment: {
        id: 'jw_pay_1',
        amount: 9550,
        currency: 'USDT',
        payment_method: {
          address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
          chain: 'TRX',
          currency: 'USDT',
        },
      },
    },
  }),
  extractCryptoAddress: () => ({
    address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
    chain: 'TRX',
    currency: 'USDT',
    qrcode: 'qr_data',
  }),
  getPaymentSession: vi.fn(),
}));
vi.mock('@/lib/korapay', () => ({
  calculatePlatformFee: (amount: number) => ({
    platformFee: 2000,
    merchantAmount: amount - 2000,
  }),
}));

import type { PayForMePaymentContext } from './pay-for-me-gateway-init';
import { initializePayForMeJuicyway } from './pay-for-me-juicyway-init';

describe('initializePayForMeJuicyway', () => {
  it('captures stablecoin deposit address and expected settlement metadata', async () => {
    process.env.JUICYWAY_SECRET_KEY = 'jw_test_secret';
    const result = await initializePayForMeJuicyway({
      context: {
        order_id: 'ord-1',
        order_number: 'ORD-1001',
        merchant_id: 'mer-1',
        merchant_slug: 'ogabassey',
        merchant_business_name: 'Ogabassey',
        paystack_subaccount_code: 'ACCT_123',
        currency: 'NGN',
        outstanding_balance: 150000,
        retained_shipping_kobo: 0,
        payment_status: 'unpaid',
        shipping_status: 'pending',
        payment_method: 'payforme',
        is_expired: false,
        is_cancelled: false,
        oxygen_claimed: false,
        paystack_enabled: true,
        korapay_enabled: false,
        wallet_paystack_dva_enabled: true,
        juicyway_enabled: true,
        preferred_local_gateway: 'paystack',
        preferred_international_gateway: 'korapay',
        existing_dva: null,
        items: [{ name: 'iPhone', type: 'physical' }],
      } satisfies PayForMePaymentContext,
      input: {
        merchant_slug: 'ogabassey',
        payer_name: 'Tunde Balogun',
        payer_email: 'tunde@example.com',
        payer_phone: '+2348012345678',
        gateway: 'juicyway',
        crypto_chain: 'TRX',
        crypto_currency: 'USDT',
      },
      callbackUrl: 'https://ogabassey.com/pay-for-me/tok',
      reference: 'baci_ref_1',
      clientIp: '41.217.100.1',
    });

    expect(result.crypto_payment?.address).toBe(
      'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE'
    );
    expect(result.crypto_payment?.expected_session_amount).toBe(9550);
    expect(result.crypto_payment?.crypto_amount).toBe('95.50');
  });
});
