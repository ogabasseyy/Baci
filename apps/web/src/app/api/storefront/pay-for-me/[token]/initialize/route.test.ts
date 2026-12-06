import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const rpcMock = vi.fn();
const paystackMock = vi.fn();
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({}),
}));
vi.mock('@/env', () => ({
  getSupabaseServiceRoleKey: () => 'test-secret-0123456789abcdef',
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ rpc: rpcMock }),
}));
vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn().mockResolvedValue(null),
}));
vi.mock('./pay-for-me-gateway-init', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    initializePayForMePaystack: (...args: unknown[]) => paystackMock(...args),
  };
});

import { POST } from './route';

const VALID_TOKEN = 'pfm_0123456789abcdef0123456789abcdef';

describe('POST /api/storefront/pay-for-me/[token]/initialize', () => {
  it('returns 410 when Pay for Me link is expired', async () => {
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          order_id: 'ord-1',
          merchant_id: 'mer-1',
          merchant_slug: 'ogabassey',
          merchant_business_name: 'Ogabassey',
          currency: 'NGN',
          outstanding_balance: 150000,
          payment_status: 'unpaid',
          is_expired: true,
          is_cancelled: false,
          oxygen_claimed: false,
          paystack_enabled: true,
        },
      ],
      error: null,
    });

    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
      {
        method: 'POST',
        body: JSON.stringify({
          merchant_slug: 'ogabassey',
          payer_name: 'Tunde',
          payer_email: 'tunde@example.com',
          payer_phone: '+2348012345678',
          gateway: 'paystack',
        }),
      }
    );
    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(410);
  });

  it('initializes Paystack and records HMAC-attested transaction via RPC', async () => {
    rpcMock
      .mockResolvedValueOnce({
        data: [
          {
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
            payment_method: 'payforme',
            is_expired: false,
            is_cancelled: false,
            oxygen_claimed: false,
            paystack_enabled: true,
            korapay_enabled: false,
            wallet_paystack_dva_enabled: true,
            juicyway_enabled: false,
            items: [],
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: 'tx-id-1', error: null });

    paystackMock.mockResolvedValueOnce({
      authorization_url: 'https://checkout.paystack.com/pay123',
      checkout_url: 'https://checkout.paystack.com/pay123',
      reference: 'BAC-TEST123',
      platformFee: 2050,
      merchantAmount: 147950,
    });

    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
      {
        method: 'POST',
        body: JSON.stringify({
          merchant_slug: 'ogabassey',
          payer_name: 'Tunde Balogun',
          payer_email: 'tunde@example.com',
          payer_phone: '+2348012345678',
          gateway: 'paystack',
        }),
      }
    );
    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: true,
      gateway: 'paystack',
      authorization_url: 'https://checkout.paystack.com/pay123',
    });
    expect(rpcMock).toHaveBeenCalledWith(
      'create_pay_for_me_payment_transaction',
      expect.objectContaining({
        p_token: VALID_TOKEN,
        p_gateway: 'paystack',
        p_server_proof: expect.objectContaining({
          version: 'pay-for-me-tx:v1',
          scope: 'pay_for_me_transaction',
        }),
      })
    );
  });

  it('rejects full-payment initialization with 409 when Credit Direct is already in progress', async () => {
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          order_id: 'ord-1',
          order_number: 'ORD-1001',
          merchant_id: 'mer-1',
          merchant_slug: 'ogabassey',
          merchant_business_name: 'Ogabassey',
          paystack_subaccount_code: 'ACCT_123',
          currency: 'NGN',
          outstanding_balance: 150000,
          retained_shipping_kobo: 0,
          payment_status: 'bnpl_pending',
          shipping_status: 'pending',
          payment_method: 'credit_direct',
          is_expired: false,
          is_cancelled: false,
          oxygen_claimed: false,
          paystack_enabled: true,
          korapay_enabled: false,
          wallet_paystack_dva_enabled: true,
          juicyway_enabled: false,
          items: [],
        },
      ],
      error: null,
    });

    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
      {
        method: 'POST',
        body: JSON.stringify({
          merchant_slug: 'ogabassey',
          payer_name: 'Tunde Balogun',
          payer_email: 'tunde@example.com',
          payer_phone: '+2348012345678',
          gateway: 'paystack',
        }),
      }
    );
    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      code: 'CREDIT_DIRECT_IN_PROGRESS',
    });
  });
});
