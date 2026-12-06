import { describe, expect, it, vi } from 'vitest';

const createDvaMock = vi.fn();
vi.mock('@/env', () => ({
  getSupabaseServiceRoleKey: () => 'test-secret-key-0123456789abcdef',
}));
vi.mock('@/lib/agentic/paystack', () => ({
  createDedicatedVirtualAccount: (...args: unknown[]) => createDvaMock(...args),
}));

import { handlePayForMeDvaInitialization } from './pay-for-me-dva-init';
import type { PayForMePaymentContext } from './pay-for-me-gateway-init';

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
  juicyway_enabled: false,
  preferred_local_gateway: 'paystack',
  preferred_international_gateway: 'korapay',
  existing_dva: null,
  items: [],
};

describe('handlePayForMeDvaInitialization', () => {
  it('reuses an existing active DVA without provisioning a new account', async () => {
    const rpc = vi.fn();
    const res = await handlePayForMeDvaInitialization({
      supabase: { rpc } as never,
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: {
        ...baseContext,
        existing_dva: {
          account_number: '8208782285',
          bank_name: 'Wema Bank',
          account_name: 'Ogabassey / Friend',
          expires_at: '2026-12-07T00:00:00Z',
        },
      },
      input: {
        merchant_slug: 'ogabassey',
        payer_name: 'Tunde',
        payer_email: 'tunde@example.com',
        payer_phone: '+2348012345678',
        payment_type: 'dva',
      },
    });
    expect(res.status).toBe(200);
    expect(createDvaMock).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('provisions and reserves a new Paystack DVA on demand via HMAC proof', async () => {
    createDvaMock.mockResolvedValueOnce({
      account_number: '9988776655',
      bank_name: 'Wema Bank',
      account_name: 'Ogabassey / Tunde',
    });
    const rpc = vi.fn().mockResolvedValue({ data: 'inserted', error: null });
    const res = await handlePayForMeDvaInitialization({
      supabase: { rpc } as never,
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: baseContext,
      input: {
        merchant_slug: 'ogabassey',
        payer_name: 'Tunde Balogun',
        payer_email: 'tunde@example.com',
        payer_phone: '+2348012345678',
        payment_type: 'dva',
      },
    });
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'reserve_pay_for_me_paystack_dva',
      expect.objectContaining({
        p_account_number: '9988776655',
        p_token: VALID_TOKEN,
      })
    );
  });
});
