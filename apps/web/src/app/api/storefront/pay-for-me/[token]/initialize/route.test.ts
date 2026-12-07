import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCheckCsrfProtection = vi.fn();
const rpcMock = vi.fn();
const paystackMock = vi.fn();
const verifyGatewayPaymentMock = vi.fn();
const juicywayInitMock = vi.fn();
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({}),
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrfProtection(...args),
}));
vi.mock('@/app/api/payments/verify/verify-gateway-payment', () => ({
  verifyGatewayPayment: (...args: unknown[]) =>
    verifyGatewayPaymentMock(...args),
}));
vi.mock('./pay-for-me-juicyway-init', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    initializePayForMeJuicyway: (...args: unknown[]) =>
      juicywayInitMock(...args),
  };
});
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

import { PayForMeCryptoSessionFailedError } from './pay-for-me-juicyway-init';
import { POST } from './route';

const VALID_TOKEN = 'pfm_0123456789abcdef0123456789abcdef';

describe('POST /api/storefront/pay-for-me/[token]/initialize', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckCsrfProtection.mockResolvedValue({ valid: true });
  });

  it('rejects requests failing CSRF protection with 403', async () => {
    mockCheckCsrfProtection.mockResolvedValueOnce({ valid: false });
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
    expect(res.status).toBe(403);
    expect(rpcMock).not.toHaveBeenCalled();
  });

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

  it('blocks card initialization with 409 when an active DVA already exists', async () => {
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
          existing_dva: {
            account_number: '9911223344',
            bank_name: 'Wema Bank',
            account_name: 'Ogabassey',
            expires_at: '2026-12-20T12:00:00.000Z',
          },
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
      code: 'TRANSFER_INSTRUCTIONS_ACTIVE',
    });
  });

  it('reuses pending crypto instructions on juicyway retry and blocks card rail with 409', async () => {
    const cryptoContext = {
      order_id: 'ord-1',
      order_number: 'ORD-1001',
      merchant_id: 'mer-1',
      merchant_slug: 'ogabassey',
      merchant_business_name: 'Ogabassey',
      paystack_subaccount_code: 'ACCT_123',
      currency: 'NGN',
      outstanding_balance: 150000,
      retained_shipping_kobo: 0,
      payment_status: 'pending',
      shipping_status: 'pending',
      payment_method: 'payforme',
      is_expired: false,
      is_cancelled: false,
      oxygen_claimed: false,
      paystack_enabled: true,
      korapay_enabled: false,
      wallet_paystack_dva_enabled: true,
      juicyway_enabled: true,
      pending_crypto_payment: {
        address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
        chain: 'TRX',
        currency: 'USDT',
        crypto_amount: '95.00',
        confirmation_time: '1-3 minutes',
        reference: 'baci_crypto_1',
      },
      items: [],
    };
    rpcMock
      .mockResolvedValueOnce({ data: [cryptoContext], error: null })
      .mockResolvedValueOnce({ data: [cryptoContext], error: null });

    const juicyRes = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Tunde Balogun',
            payer_email: 'tunde@example.com',
            payer_phone: '+2348012345678',
            gateway: 'juicyway',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(juicyRes.status).toBe(200);
    expect(await juicyRes.json()).toMatchObject({
      success: true,
      reference: 'baci_crypto_1',
      crypto_payment: { address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' },
    });

    const cardRes = await POST(
      new NextRequest(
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
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(cardRes.status).toBe(409);
    expect(await cardRes.json()).toMatchObject({
      code: 'TRANSFER_INSTRUCTIONS_ACTIVE',
    });
  });

  it('blocks DVA provisioning with 409 when a card payment attempt is already pending', async () => {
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
          payment_status: 'pending',
          shipping_status: 'pending',
          payment_method: 'payforme',
          is_expired: false,
          is_cancelled: false,
          oxygen_claimed: false,
          has_gateway_attempt: true,
          paystack_enabled: true,
          korapay_enabled: false,
          wallet_paystack_dva_enabled: true,
          juicyway_enabled: true,
          existing_dva: null,
          items: [],
        },
      ],
      error: null,
    });

    const res = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Tunde Balogun',
            payer_email: 'tunde@example.com',
            payer_phone: '+2348012345678',
            gateway: 'paystack',
            payment_type: 'dva',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      code: 'TRANSFER_INSTRUCTIONS_ACTIVE',
    });
  });

  it('blocks Juicyway crypto initialization with 409 when a card payment attempt is already pending', async () => {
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
          payment_status: 'pending',
          shipping_status: 'pending',
          payment_method: 'payforme',
          is_expired: false,
          is_cancelled: false,
          oxygen_claimed: false,
          has_gateway_attempt: true,
          paystack_enabled: true,
          korapay_enabled: false,
          wallet_paystack_dva_enabled: true,
          juicyway_enabled: true,
          existing_dva: null,
          pending_crypto_payment: null,
          items: [],
        },
      ],
      error: null,
    });

    const res = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Tunde Balogun',
            payer_email: 'tunde@example.com',
            payer_phone: '+2348012345678',
            gateway: 'juicyway',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      code: 'TRANSFER_INSTRUCTIONS_ACTIVE',
    });
  });

  it('rejects a second parallel card session with 409 before calling the gateway when a payment attempt is already pending', async () => {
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
          payment_status: 'pending',
          shipping_status: 'pending',
          payment_method: 'payforme',
          is_expired: false,
          is_cancelled: false,
          oxygen_claimed: false,
          has_gateway_attempt: true,
          paystack_enabled: true,
          korapay_enabled: true,
          wallet_paystack_dva_enabled: true,
          juicyway_enabled: true,
          existing_dva: null,
          pending_crypto_payment: null,
          items: [],
        },
      ],
      error: null,
    });

    const res = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient Two',
            payer_email: 'two@example.com',
            payer_phone: '+2348012345679',
            gateway: 'paystack',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      code: 'PAYMENT_ATTEMPT_IN_PROGRESS',
    });
    expect(paystackMock).not.toHaveBeenCalled();
  });

  it('returns 409 without leaking authorization_url when concurrent card initialization loses the DB lock', async () => {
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
            shipping_status: 'pending',
            payment_method: 'payforme',
            is_expired: false,
            is_cancelled: false,
            oxygen_claimed: false,
            has_gateway_attempt: false,
            paystack_enabled: true,
            korapay_enabled: false,
            wallet_paystack_dva_enabled: true,
            juicyway_enabled: false,
            items: [],
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'payment_attempt_in_progress' },
      });

    paystackMock.mockResolvedValueOnce({
      authorization_url: 'https://checkout.paystack.com/raced-session',
      checkout_url: 'https://checkout.paystack.com/raced-session',
      reference: 'BAC-RACED2',
      platformFee: 2050,
      merchantAmount: 147950,
    });

    const res = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient Two',
            payer_email: 'two@example.com',
            payer_phone: '+2348012345679',
            gateway: 'paystack',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json).toMatchObject({ code: 'PAYMENT_ATTEMPT_IN_PROGRESS' });
    expect(json.authorization_url).toBeUndefined();
  });

  it('resumes a live pending Paystack checkout attempt on same-gateway retry instead of returning 409', async () => {
    verifyGatewayPaymentMock.mockResolvedValueOnce({
      success: true,
      status: 'abandoned',
    });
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
          payment_status: 'pending',
          shipping_status: 'pending',
          payment_method: 'payforme',
          is_expired: false,
          is_cancelled: false,
          oxygen_claimed: false,
          has_gateway_attempt: true,
          pending_checkout_attempt: {
            gateway: 'paystack',
            reference: 'BAC-EXISTING1',
            authorization_url: 'https://checkout.paystack.com/existing-url',
            created_at: new Date().toISOString(),
          },
          paystack_enabled: true,
          korapay_enabled: false,
          wallet_paystack_dva_enabled: true,
          juicyway_enabled: false,
          items: [],
        },
      ],
      error: null,
    });

    const res = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient One',
            payer_email: 'one@example.com',
            payer_phone: '+2348012345678',
            gateway: 'paystack',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: true,
      gateway: 'paystack',
      reference: 'BAC-EXISTING1',
      authorization_url: 'https://checkout.paystack.com/existing-url',
      resumed: true,
    });
    expect(paystackMock).not.toHaveBeenCalled();
  });

  it('retires a failed pending checkout attempt and initializes a fresh payment cleanly', async () => {
    verifyGatewayPaymentMock.mockResolvedValueOnce({
      success: true,
      status: 'failed',
    });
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
            payment_status: 'pending',
            shipping_status: 'pending',
            payment_method: 'payforme',
            is_expired: false,
            is_cancelled: false,
            oxygen_claimed: false,
            has_gateway_attempt: true,
            pending_checkout_attempt: {
              gateway: 'paystack',
              reference: 'BAC-DEAD1',
              authorization_url: 'https://checkout.paystack.com/dead-url',
              created_at: new Date().toISOString(),
            },
            paystack_enabled: true,
            korapay_enabled: false,
            wallet_paystack_dva_enabled: true,
            juicyway_enabled: false,
            items: [],
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: 'tx-fresh-1', error: null });

    paystackMock.mockResolvedValueOnce({
      authorization_url: 'https://checkout.paystack.com/fresh-url',
      checkout_url: 'https://checkout.paystack.com/fresh-url',
      reference: 'BAC-FRESH1',
      platformFee: 2050,
      merchantAmount: 147950,
    });

    const res = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient One',
            payer_email: 'one@example.com',
            payer_phone: '+2348012345678',
            gateway: 'paystack',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: true,
      reference: 'BAC-FRESH1',
      authorization_url: 'https://checkout.paystack.com/fresh-url',
    });
    expect(rpcMock).toHaveBeenCalledWith(
      'mark_pay_for_me_payment_failed',
      expect.objectContaining({
        p_token: VALID_TOKEN,
        p_gateway_reference: 'BAC-DEAD1',
        p_terminal_status: 'failed',
      })
    );
  });

  it('retires a terminal Juicyway session via mark_pay_for_me_payment_failed and returns 409 CRYPTO_SESSION_FAILED', async () => {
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
            payment_status: 'pending',
            shipping_status: 'pending',
            payment_method: 'payforme',
            is_expired: false,
            is_cancelled: false,
            oxygen_claimed: false,
            has_gateway_attempt: true,
            pending_juicyway_session: {
              reference: 'JW-TERM-1',
              session_id: 'jw-term-sess',
              chain: 'TRX',
              currency: 'USDT',
              expected_session_amount: 10000,
              expected_session_currency: 'USDT',
              platform_fee: 0,
              merchant_amount: 150000,
            },
            paystack_enabled: true,
            korapay_enabled: false,
            wallet_paystack_dva_enabled: true,
            juicyway_enabled: true,
            items: [],
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: true, error: null });

    juicywayInitMock.mockRejectedValueOnce(
      new PayForMeCryptoSessionFailedError('JW-TERM-1', 'failed')
    );

    const res = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient One',
            payer_email: 'one@example.com',
            payer_phone: '+2348012345678',
            gateway: 'juicyway',
            crypto_chain: 'TRX',
            crypto_currency: 'USDT',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      code: 'CRYPTO_SESSION_FAILED',
    });
    expect(rpcMock).toHaveBeenCalledWith(
      'mark_pay_for_me_payment_failed',
      expect.objectContaining({
        p_token: VALID_TOKEN,
        p_gateway_reference: 'JW-TERM-1',
        p_terminal_status: 'failed',
      })
    );
  });

  it('persists updated juicyway_expected_amount metadata on addressless post-capture callbacks and skips duplicate write once address is persisted', async () => {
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
            shipping_status: 'pending',
            payment_method: 'payforme',
            is_expired: false,
            is_cancelled: false,
            oxygen_claimed: false,
            paystack_enabled: true,
            korapay_enabled: false,
            wallet_paystack_dva_enabled: true,
            juicyway_enabled: true,
            items: [],
          },
        ],
        error: null,
      })
      .mockResolvedValue({ data: 'tx-jw-1', error: null });

    juicywayInitMock.mockImplementationOnce(
      async ({
        onSessionCaptured,
      }: {
        onSessionCaptured?: (res: unknown) => Promise<void>;
      }) => {
        await onSessionCaptured?.({
          authorization_url: '',
          reference: 'baci_jw_1',
          platformFee: 0,
          merchantAmount: 150000,
          sessionId: 'jw-sess-1',
          crypto_address_pending: true,
          crypto_payment: {
            address: '',
            chain: 'TRX',
            currency: 'USDT',
            amount: 15000000,
            crypto_amount: '100.00',
            expected_session_amount: 10000,
            expected_session_currency: 'USDT',
            confirmation_time: '2-5 minutes',
          },
        });
        const finalResult = {
          authorization_url: '',
          reference: 'baci_jw_1',
          platformFee: 0,
          merchantAmount: 150000,
          sessionId: 'jw-sess-1',
          crypto_payment: {
            address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
            chain: 'TRX',
            currency: 'USDT',
            amount: 15000000,
            crypto_amount: '101.50',
            expected_session_amount: 10150,
            expected_session_currency: 'USDT',
            confirmation_time: '2-5 minutes',
          },
        };
        await onSessionCaptured?.(finalResult);
        return finalResult;
      }
    );

    const res = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient One',
            payer_email: 'one@example.com',
            payer_phone: '+2348012345678',
            gateway: 'juicyway',
            crypto_chain: 'TRX',
            crypto_currency: 'USDT',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );

    expect(res.status).toBe(200);
    const txCalls = rpcMock.mock.calls.filter(
      ([fn]) => fn === 'create_pay_for_me_payment_transaction'
    );
    expect(txCalls).toHaveLength(2);
    expect(txCalls[0]?.[1]).toMatchObject({
      p_session_id: 'jw-sess-1',
      p_metadata: expect.objectContaining({
        juicyway_expected_amount: 10000,
        juicyway_expected_currency: 'USDT',
      }),
    });
    expect(txCalls[0]?.[1]?.p_metadata).not.toHaveProperty('crypto_address');
    expect(txCalls[1]?.[1]).toMatchObject({
      p_session_id: 'jw-sess-1',
      p_metadata: expect.objectContaining({
        juicyway_expected_amount: 10150,
        juicyway_expected_currency: 'USDT',
        crypto_address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
      }),
    });
  });

  it('aborts Paystack initialization with 409 when atomic pre-provider reservation loses the order lock and retires reserved row on definitive 4xx error', async () => {
    const baseCtx = {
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
      items: [],
    };
    rpcMock
      .mockResolvedValueOnce({ data: [baseCtx], error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'payment_attempt_in_progress' },
      });

    paystackMock.mockImplementationOnce(
      async ({
        onBeforeProviderCall,
      }: {
        onBeforeProviderCall?: (r: {
          reference: string;
          platformFee: number;
          merchantAmount: number;
        }) => Promise<void>;
      }) => {
        await onBeforeProviderCall?.({
          reference: 'BAC-LOCKED',
          platformFee: 2050,
          merchantAmount: 147950,
        });
        throw new Error('should not call Paystack after lock loss');
      }
    );

    const conflictRes = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient One',
            payer_email: 'one@example.com',
            payer_phone: '+2348012345678',
            gateway: 'paystack',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(conflictRes.status).toBe(409);
    expect(await conflictRes.json()).toMatchObject({
      code: 'PAYMENT_ATTEMPT_IN_PROGRESS',
    });

    vi.clearAllMocks();
    rpcMock
      .mockResolvedValueOnce({ data: [baseCtx], error: null })
      .mockResolvedValueOnce({ data: 'tx-reserved', error: null })
      .mockResolvedValueOnce({ data: true, error: null });

    paystackMock.mockImplementationOnce(
      async ({
        onBeforeProviderCall,
      }: {
        onBeforeProviderCall?: (r: {
          reference: string;
          platformFee: number;
          merchantAmount: number;
        }) => Promise<void>;
      }) => {
        await onBeforeProviderCall?.({
          reference: 'BAC-400-ERR',
          platformFee: 2050,
          merchantAmount: 147950,
        });
        throw new Error('Paystack API Error 400: Invalid email address');
      }
    );

    const rejectedRes = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient One',
            payer_email: 'one@example.com',
            payer_phone: '+2348012345678',
            gateway: 'paystack',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(rejectedRes.status).toBe(502);
    expect(rpcMock).toHaveBeenCalledWith(
      'mark_pay_for_me_payment_failed',
      expect.objectContaining({
        p_token: VALID_TOKEN,
        p_gateway_reference: 'BAC-400-ERR',
        p_terminal_status: 'failed',
      })
    );
  });

  it('rejects failed, abandoned, and expired orders with 409 ORDER_NOT_PAYABLE before calling any provider', async () => {
    for (const payment_status of ['failed', 'abandoned', 'expired']) {
      vi.clearAllMocks();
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
            payment_status,
            shipping_status: 'pending',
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
      });

      const res = await POST(
        new NextRequest(
          `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
          {
            method: 'POST',
            body: JSON.stringify({
              merchant_slug: 'ogabassey',
              payer_name: 'Recipient One',
              payer_email: 'one@example.com',
              payer_phone: '+2348012345678',
              gateway: 'paystack',
            }),
          }
        ),
        { params: Promise.resolve({ token: VALID_TOKEN }) }
      );
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'ORDER_NOT_PAYABLE' });
      expect(paystackMock).not.toHaveBeenCalled();
    }
  });

  it('recovers a URL-less Paystack reservation via access_code and retires stale unrecoverable URL-less reservations', async () => {
    const baseCtx = {
      order_id: 'ord-1',
      order_number: 'ORD-1001',
      merchant_id: 'mer-1',
      merchant_slug: 'ogabassey',
      merchant_business_name: 'Ogabassey',
      paystack_subaccount_code: 'ACCT_123',
      currency: 'NGN',
      outstanding_balance: 150000,
      retained_shipping_kobo: 0,
      payment_status: 'pending',
      shipping_status: 'pending',
      payment_method: 'payforme',
      is_expired: false,
      is_cancelled: false,
      oxygen_claimed: false,
      has_gateway_attempt: true,
      paystack_enabled: true,
      korapay_enabled: false,
      wallet_paystack_dva_enabled: true,
      juicyway_enabled: false,
      items: [],
    };

    // Case 1: Paystack verify returns access_code -> recover checkout URL immediately.
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          ...baseCtx,
          pending_checkout_attempt: {
            gateway: 'paystack',
            reference: 'BAC-URL-LESS-1',
            authorization_url: null,
            created_at: new Date().toISOString(),
          },
        },
      ],
      error: null,
    });
    verifyGatewayPaymentMock.mockResolvedValueOnce({
      success: true,
      status: 'abandoned',
      gatewayResponse: { access_code: 'acc_recover_12345' },
    });

    const recovered = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient One',
            payer_email: 'one@example.com',
            payer_phone: '+2348012345678',
            gateway: 'paystack',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(recovered.status).toBe(200);
    expect(await recovered.json()).toMatchObject({
      success: true,
      resumed: true,
      reference: 'BAC-URL-LESS-1',
      authorization_url: 'https://checkout.paystack.com/acc_recover_12345',
    });

    // Case 2a: Stale (> 2 min) URL-less reservation that provider still reports as
    // pending MUST NOT be retired so a slow original initializer cannot race a retry.
    vi.clearAllMocks();
    mockCheckCsrfProtection.mockResolvedValue({ valid: true });
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          ...baseCtx,
          pending_checkout_attempt: {
            gateway: 'paystack',
            reference: 'BAC-URL-LESS-LIVE',
            authorization_url: null,
            created_at: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
          },
        },
      ],
      error: null,
    });
    verifyGatewayPaymentMock.mockResolvedValueOnce({
      success: true,
      status: 'pending',
      gatewayResponse: {},
    });

    const stillPending = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient One',
            payer_email: 'one@example.com',
            payer_phone: '+2348012345678',
            gateway: 'paystack',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(stillPending.status).toBe(409);
    expect(await stillPending.json()).toMatchObject({
      code: 'PAYMENT_ATTEMPT_IN_PROGRESS',
    });
    expect(rpcMock).not.toHaveBeenCalledWith(
      'mark_pay_for_me_payment_failed',
      expect.anything()
    );

    // Case 2b: Stale (> 2 min) URL-less reservation confirmed abandoned by the
    // provider with no recoverable URL retires cleanly and allows retry.
    vi.clearAllMocks();
    mockCheckCsrfProtection.mockResolvedValue({ valid: true });
    rpcMock
      .mockResolvedValueOnce({
        data: [
          {
            ...baseCtx,
            pending_checkout_attempt: {
              gateway: 'paystack',
              reference: 'BAC-URL-LESS-STALE',
              authorization_url: null,
              created_at: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
            },
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: 'tx-fresh', error: null });
    verifyGatewayPaymentMock.mockResolvedValueOnce({
      success: true,
      status: 'abandoned',
      gatewayResponse: {},
    });
    paystackMock.mockResolvedValueOnce({
      authorization_url: 'https://checkout.paystack.com/fresh123',
      checkout_url: 'https://checkout.paystack.com/fresh123',
      reference: 'BAC-FRESH-123',
      platformFee: 2050,
      merchantAmount: 147950,
    });

    const retried = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient One',
            payer_email: 'one@example.com',
            payer_phone: '+2348012345678',
            gateway: 'paystack',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(retried.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledWith(
      'mark_pay_for_me_payment_failed',
      expect.objectContaining({
        p_gateway_reference: 'BAC-URL-LESS-STALE',
        p_terminal_status: 'abandoned',
      })
    );
  });

  it('resolves omitted gateway to juicyway on juicyway-only merchants and returns NO_AVAILABLE_RAIL on installment-only merchants', async () => {
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          order_id: 'ord-installment-only',
          order_number: 'ORD-INST-1',
          merchant_id: 'mer-1',
          merchant_slug: 'ogabassey',
          merchant_business_name: 'Ogabassey',
          paystack_subaccount_code: null,
          currency: 'NGN',
          outstanding_balance: 150000,
          retained_shipping_kobo: 0,
          payment_status: 'unpaid',
          shipping_status: 'pending',
          payment_method: 'payforme',
          is_expired: false,
          is_cancelled: false,
          oxygen_claimed: false,
          has_gateway_attempt: false,
          paystack_enabled: false,
          korapay_enabled: false,
          wallet_paystack_dva_enabled: false,
          juicyway_enabled: false,
          items: [],
        },
      ],
      error: null,
    });

    const noRailRes = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient One',
            payer_email: 'one@example.com',
            payer_phone: '+2348012345678',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(noRailRes.status).toBe(400);
    expect(await noRailRes.json()).toMatchObject({ code: 'NO_AVAILABLE_RAIL' });

    rpcMock
      .mockResolvedValueOnce({
        data: [
          {
            order_id: 'ord-juicyway-only',
            order_number: 'ORD-JW-1',
            merchant_id: 'mer-1',
            merchant_slug: 'ogabassey',
            merchant_business_name: 'Ogabassey',
            paystack_subaccount_code: null,
            currency: 'NGN',
            outstanding_balance: 150000,
            retained_shipping_kobo: 0,
            payment_status: 'unpaid',
            shipping_status: 'pending',
            payment_method: 'payforme',
            is_expired: false,
            is_cancelled: false,
            oxygen_claimed: false,
            has_gateway_attempt: false,
            paystack_enabled: false,
            korapay_enabled: false,
            wallet_paystack_dva_enabled: false,
            juicyway_enabled: true,
            items: [],
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: 'tx-jw-default', error: null });
    juicywayInitMock.mockResolvedValueOnce({
      authorization_url: '',
      checkout_url: '',
      reference: 'BAC-JW-DEFAULT',
      platformFee: 0,
      merchantAmount: 150000,
      sessionId: 'jw_sess_default',
      crypto_payment: {
        address: 'TDefaultWallet123',
        chain: 'TRX',
        currency: 'USDT',
        amount: 150000,
        crypto_amount: '100.00',
        expected_session_amount: 10000,
        expected_session_currency: 'USDT',
        confirmation_time: '1-5 minutes',
      },
    });

    const juicywayRes = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Recipient One',
            payer_email: 'one@example.com',
            payer_phone: '+2348012345678',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(juicywayRes.status).toBe(200);
    expect(await juicywayRes.json()).toMatchObject({
      success: true,
      gateway: 'juicyway',
      reference: 'BAC-JW-DEFAULT',
    });
    expect(juicywayInitMock).toHaveBeenCalledTimes(1);
  });

  it('allows recovery-only DVA reconciliation after link expiry when a provisioning fence exists, while still rejecting fresh expired DVA requests', async () => {
    // 1. Expired link WITHOUT a fence or existing DVA -> still rejected 410.
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          order_id: 'ord-expired-no-fence',
          order_number: 'ORD-EXP-1',
          merchant_id: 'mer-1',
          merchant_slug: 'ogabassey',
          merchant_business_name: 'Ogabassey',
          paystack_subaccount_code: 'ACCT_123',
          currency: 'NGN',
          outstanding_balance: 50000,
          retained_shipping_kobo: 0,
          payment_status: 'unpaid',
          shipping_status: 'pending',
          payment_method: 'payforme',
          is_expired: true,
          is_cancelled: false,
          oxygen_claimed: false,
          has_gateway_attempt: false,
          has_dva_provisioning_fence: false,
          paystack_enabled: true,
          korapay_enabled: false,
          wallet_paystack_dva_enabled: true,
          juicyway_enabled: false,
          existing_dva: null,
          items: [],
        },
      ],
      error: null,
    });

    const rejectedRes = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Tunde Balogun',
            payer_email: 'tunde@example.com',
            payer_phone: '+2348012345678',
            gateway: 'paystack',
            payment_type: 'dva',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(rejectedRes.status).toBe(410);
    expect(await rejectedRes.json()).toMatchObject({ code: 'LINK_EXPIRED' });
    expect(rpcMock).toHaveBeenCalledTimes(1);

    // 2. Expired link WITH a provisioning fence -> enters DVA recovery path.
    rpcMock
      .mockResolvedValueOnce({
        data: [
          {
            order_id: 'ord-expired-fenced',
            order_number: 'ORD-EXP-2',
            merchant_id: 'mer-1',
            merchant_slug: 'ogabassey',
            merchant_business_name: 'Ogabassey',
            paystack_subaccount_code: 'ACCT_123',
            currency: 'NGN',
            outstanding_balance: 50000,
            retained_shipping_kobo: 0,
            payment_status: 'unpaid',
            shipping_status: 'pending',
            payment_method: 'payforme',
            is_expired: true,
            is_cancelled: false,
            oxygen_claimed: false,
            has_gateway_attempt: false,
            has_dva_provisioning_fence: true,
            paystack_enabled: true,
            korapay_enabled: false,
            wallet_paystack_dva_enabled: true,
            juicyway_enabled: false,
            existing_dva: null,
            items: [],
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [
          {
            status: 'existing',
            account_number: '9988776655',
            bank_name: 'Wema Bank',
            account_name: 'Ogabassey / Recovered',
            expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
          },
        ],
        error: null,
      });

    const recoveredRes = await POST(
      new NextRequest(
        `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/initialize`,
        {
          method: 'POST',
          body: JSON.stringify({
            merchant_slug: 'ogabassey',
            payer_name: 'Tunde Balogun',
            payer_email: 'tunde@example.com',
            payer_phone: '+2348012345678',
            gateway: 'paystack',
            payment_type: 'dva',
          }),
        }
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(recoveredRes.status).toBe(200);
    expect(await recoveredRes.json()).toMatchObject({
      success: true,
      gateway: 'paystack',
      dva: { account_number: '9988776655', bank_name: 'Wema Bank' },
    });
  });

  it('returns a generic 502 error message without leaking internal provider error details', async () => {
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          order_id: 'ord-err-1',
          order_number: 'ORD-ERR-1',
          merchant_id: 'mer-1',
          merchant_slug: 'ogabassey',
          merchant_business_name: 'Ogabassey',
          paystack_subaccount_code: 'ACCT_123',
          currency: 'NGN',
          outstanding_balance: 50000,
          retained_shipping_kobo: 0,
          payment_status: 'unpaid',
          shipping_status: 'pending',
          payment_method: 'payforme',
          is_expired: false,
          is_cancelled: false,
          oxygen_claimed: false,
          has_gateway_attempt: false,
          paystack_enabled: true,
          korapay_enabled: false,
          wallet_paystack_dva_enabled: false,
          juicyway_enabled: false,
          existing_dva: null,
          items: [],
        },
      ],
      error: null,
    });
    paystackMock.mockRejectedValueOnce(
      new Error('Internal Paystack secret config failure: sk_live_secret')
    );

    const res = await POST(
      new NextRequest(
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
      ),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({
      error: 'Failed to initialize payment. Please try again.',
      code: 'PAYMENT_INIT_ERROR',
    });
    expect(JSON.stringify(body)).not.toContain('sk_live_secret');
  });
});
