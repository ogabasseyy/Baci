import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const TEST_PROOF_SECRET = randomBytes(16).toString('hex');
const createDedicatedVirtualAccountMock = vi.fn();
const getOrCreatePaystackCustomerMock = vi.fn();
const getDedicatedAccountsMock = vi.fn();

vi.mock('@/env', () => ({
  getSupabaseServiceRoleKey: () => TEST_PROOF_SECRET,
}));

vi.mock('@/lib/agentic/paystack', () => ({
  createDedicatedVirtualAccount: (...args: unknown[]) =>
    createDedicatedVirtualAccountMock(...args),
  getOrCreatePaystackCustomer: (...args: unknown[]) =>
    getOrCreatePaystackCustomerMock(...args),
}));

vi.mock('@/lib/paystack', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    getDedicatedAccounts: (...args: unknown[]) =>
      getDedicatedAccountsMock(...args),
  };
});

import { handlePayForMeDvaInitialization } from './pay-for-me-dva-init';

const VALID_TOKEN = 'pfm_0123456789abcdef0123456789abcdef';
const baseContext = {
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
  preferred_local_gateway: 'paystack',
  preferred_international_gateway: 'paystack',
  is_expired: false,
  is_cancelled: false,
  oxygen_claimed: false,
  paystack_enabled: true,
  korapay_enabled: false,
  wallet_paystack_dva_enabled: true,
  juicyway_enabled: false,
  items: [],
  existing_dva: null,
};

const baseInput = {
  merchant_slug: 'ogabassey',
  payer_name: 'Tunde Balogun',
  payer_email: 'tunde@example.com',
  payer_phone: '+2348012345678',
  gateway: 'paystack' as const,
  payment_type: 'dva' as const,
};

describe('handlePayForMeDvaInitialization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getOrCreatePaystackCustomerMock.mockResolvedValue('CUS_test123');
    getDedicatedAccountsMock.mockResolvedValue({ success: true, data: [] });
  });

  it('polls when another request is provisioning and returns the single winner DVA without calling Paystack', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [{ status: 'in_progress' }],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [
          {
            status: 'existing',
            account_number: '9911223344',
            bank_name: 'Wema Bank',
            account_name: 'Ogabassey / Winner',
            expires_at: '2026-12-06T23:00:00.000Z',
          },
        ],
        error: null,
      });

    const res = await handlePayForMeDvaInitialization({
      supabase: { rpc },
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: baseContext,
      input: baseInput,
      pollDelayMs: 1,
    });

    expect(res.status).toBe(200);
    expect(getOrCreatePaystackCustomerMock).not.toHaveBeenCalled();
    expect(createDedicatedVirtualAccountMock).not.toHaveBeenCalled();
    expect(await res.json()).toMatchObject({
      success: true,
      dva: { account_number: '9911223344', bank_name: 'Wema Bank' },
    });
  });

  it('releases the claim on a definitive Paystack 4xx rejection', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ status: 'claimed' }], error: null })
      .mockResolvedValueOnce({ data: [{ status: 'claimed' }], error: null })
      .mockResolvedValueOnce({ data: [{ status: 'released' }], error: null });
    createDedicatedVirtualAccountMock.mockRejectedValueOnce(
      new Error('Paystack API Error 400: Invalid phone number')
    );

    await expect(
      handlePayForMeDvaInitialization({
        supabase: { rpc },
        merchantSlug: 'ogabassey',
        token: VALID_TOKEN,
        context: baseContext,
        input: baseInput,
        pollDelayMs: 1,
      })
    ).rejects.toThrow('Paystack API Error 400');

    expect(rpc).toHaveBeenNthCalledWith(
      3,
      'claim_pay_for_me_dva_provisioning',
      expect.objectContaining({ p_release: true })
    );
  });

  it('fences the order as indeterminate on timeout/5xx instead of releasing for a second POST /dedicated_account', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ status: 'claimed' }], error: null })
      .mockResolvedValueOnce({ data: [{ status: 'claimed' }], error: null })
      .mockResolvedValueOnce({
        data: [{ status: 'indeterminate' }],
        error: null,
      });
    createDedicatedVirtualAccountMock.mockImplementationOnce(
      (_customer: unknown, options: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        })
    );

    const res = await handlePayForMeDvaInitialization({
      supabase: { rpc },
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: baseContext,
      input: baseInput,
      pollDelayMs: 1,
      provisionTimeoutMs: 15,
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      code: 'DVA_PROVISIONING_INDETERMINATE',
    });
    expect(rpc).toHaveBeenNthCalledWith(
      3,
      'claim_pay_for_me_dva_provisioning',
      expect.objectContaining({
        p_release: false,
        p_mark_indeterminate: true,
        p_customer_code: 'CUS_test123',
      })
    );
  });

  it('reconciles an indeterminate fence read-only via getDedicatedAccounts without creating a second DVA', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            status: 'indeterminate',
            customer_code: 'CUS_test123',
            payer_email: 'tunde@example.com',
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: 'inserted', error: null });
    getDedicatedAccountsMock.mockResolvedValueOnce({
      success: true,
      data: [
        {
          account_number: '8877665544',
          account_name: 'Ogabassey / Tunde',
          bank: { name: 'Wema Bank', id: 1, slug: 'wema-bank' },
          active: true,
          assigned: true,
          currency: 'NGN',
          updated_at: '2026-12-07T02:00:00.000Z',
          split_config: { subaccount: 'ACCT_123' },
        },
      ],
    });

    const res = await handlePayForMeDvaInitialization({
      supabase: { rpc },
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: baseContext,
      input: baseInput,
      pollDelayMs: 1,
    });

    expect(res.status).toBe(200);
    expect(createDedicatedVirtualAccountMock).not.toHaveBeenCalled();
    expect(getDedicatedAccountsMock).toHaveBeenCalledWith('CUS_test123');
    expect(await res.json()).toMatchObject({
      success: true,
      dva: { account_number: '8877665544', bank_name: 'Wema Bank' },
    });
  });

  it('rejects DVAs with missing or mismatched split_config and accepts exact JSON-string subaccount matches', async () => {
    const rpcMismatch = vi.fn().mockResolvedValueOnce({
      data: [
        {
          status: 'indeterminate',
          customer_code: 'CUS_test123',
          payer_email: 'tunde@example.com',
        },
      ],
      error: null,
    });
    getDedicatedAccountsMock.mockResolvedValueOnce({
      success: true,
      data: [
        {
          account_number: '1111111111',
          account_name: 'Other Merchant',
          bank: { name: 'Wema Bank', id: 1, slug: 'wema-bank' },
          active: true,
          assigned: true,
          currency: 'NGN',
          updated_at: '2026-12-07T02:05:00.000Z',
          split_config: null,
        },
        {
          account_number: '2222222222',
          account_name: 'Wrong Subaccount',
          bank: { name: 'Wema Bank', id: 1, slug: 'wema-bank' },
          active: true,
          assigned: true,
          currency: 'NGN',
          updated_at: '2026-12-07T02:04:00.000Z',
          split_config: JSON.stringify({ subaccount: 'ACCT_OTHER' }),
        },
      ],
    });

    const rejected = await handlePayForMeDvaInitialization({
      supabase: { rpc: rpcMismatch },
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: baseContext,
      input: baseInput,
      pollDelayMs: 1,
    });
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toMatchObject({
      code: 'DVA_PROVISIONING_INDETERMINATE',
    });
    expect(rpcMismatch).toHaveBeenCalledTimes(1);

    const rpcMatch = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            status: 'indeterminate',
            customer_code: 'CUS_test123',
            payer_email: 'tunde@example.com',
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: 'inserted', error: null });
    getDedicatedAccountsMock.mockResolvedValueOnce({
      success: true,
      data: [
        {
          account_number: '3333333333',
          account_name: 'Exact JSON Match',
          bank: { name: 'Wema Bank', id: 1, slug: 'wema-bank' },
          active: true,
          assigned: true,
          currency: 'NGN',
          updated_at: '2026-12-07T02:06:00.000Z',
          split_config: JSON.stringify({ subaccount: 'ACCT_123' }),
        },
      ],
    });

    const accepted = await handlePayForMeDvaInitialization({
      supabase: { rpc: rpcMatch },
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: baseContext,
      input: baseInput,
      pollDelayMs: 1,
    });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({
      success: true,
      dva: { account_number: '3333333333' },
    });
  });

  it('retains the indeterminate fence after the 2-minute settle window once customer_code is persisted even when getDedicatedAccounts returns empty', async () => {
    const staleStartedAt = new Date(Date.now() - 3 * 60 * 1000).toISOString();
    const rpc = vi.fn().mockResolvedValueOnce({
      data: [
        {
          status: 'indeterminate',
          customer_code: 'CUS_test123',
          payer_email: 'tunde@example.com',
          started_at: staleStartedAt,
        },
      ],
      error: null,
    });
    getDedicatedAccountsMock.mockResolvedValueOnce({
      success: true,
      data: [],
    });

    const res = await handlePayForMeDvaInitialization({
      supabase: { rpc },
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: baseContext,
      input: baseInput,
      pollDelayMs: 1,
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      code: 'DVA_PROVISIONING_INDETERMINATE',
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(createDedicatedVirtualAccountMock).not.toHaveBeenCalled();
  });

  it('retires an indeterminate fence automatically only for pre-dispatch crashes without a persisted customer_code after the 2-minute settle window', async () => {
    const staleStartedAt = new Date(Date.now() - 3 * 60 * 1000).toISOString();
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            status: 'indeterminate',
            customer_code: null,
            payer_email: 'tunde@example.com',
            started_at: staleStartedAt,
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [{ status: 'cleared' }],
        error: null,
      });

    const res = await handlePayForMeDvaInitialization({
      supabase: { rpc },
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: baseContext,
      input: baseInput,
      pollDelayMs: 1,
    });

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      code: 'DVA_PROVISIONING_CLEARED',
    });
    expect(getDedicatedAccountsMock).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenNthCalledWith(
      2,
      'claim_pay_for_me_dva_provisioning',
      expect.objectContaining({
        p_release: true,
        p_clear_indeterminate: true,
      })
    );
  });

  it('returns 409 ORDER_NOT_PAYABLE without exposing DVA when order cancels before reserve', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ status: 'claimed' }], error: null })
      .mockResolvedValueOnce({ data: [{ status: 'claimed' }], error: null })
      .mockResolvedValueOnce({ data: 'ineligible', error: null });
    createDedicatedVirtualAccountMock.mockResolvedValueOnce({
      account_number: '9911223344',
      bank_name: 'Wema Bank',
      account_name: 'Ogabassey / Tunde',
    });

    const res = await handlePayForMeDvaInitialization({
      supabase: { rpc },
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: baseContext,
      input: baseInput,
      pollDelayMs: 1,
    });

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body).toMatchObject({ code: 'ORDER_NOT_PAYABLE' });
    expect(body.dva).toBeUndefined();
  });

  it('reconciles a pre-expiry indeterminate DVA after link expiry without creating a new DVA', async () => {
    const startedAt = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            status: 'indeterminate',
            customer_code: 'CUS_test123',
            payer_email: 'tunde@example.com',
            started_at: startedAt,
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: 'inserted', error: null });
    getDedicatedAccountsMock.mockResolvedValueOnce({
      success: true,
      data: [
        {
          account_number: '7766554433',
          account_name: 'Ogabassey / Recovered',
          bank: { name: 'Wema Bank', id: 1, slug: 'wema-bank' },
          active: true,
          assigned: true,
          currency: 'NGN',
          updated_at: startedAt,
          split_config: { subaccount: 'ACCT_123' },
        },
      ],
    });

    const res = await handlePayForMeDvaInitialization({
      supabase: { rpc },
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: {
        ...baseContext,
        is_expired: true,
        has_dva_provisioning_fence: true,
        wallet_paystack_dva_enabled: false,
      },
      input: baseInput,
      pollDelayMs: 1,
    });

    expect(res.status).toBe(200);
    expect(createDedicatedVirtualAccountMock).not.toHaveBeenCalled();
    expect(getDedicatedAccountsMock).toHaveBeenCalledWith('CUS_test123');
    const body = await res.json();
    expect(body).toMatchObject({
      success: true,
      dva: {
        account_number: '7766554433',
        expires_at: new Date(
          Date.parse(startedAt) + 90 * 60 * 1000
        ).toISOString(),
      },
    });
  });

  it('persists a >90m old indeterminate DVA for webhook attribution after link expiry and returns 410 LINK_EXPIRED', async () => {
    const oldStartedAt = new Date(Date.now() - 120 * 60 * 1000).toISOString();
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            status: 'indeterminate',
            customer_code: 'CUS_test123',
            payer_email: 'tunde@example.com',
            started_at: oldStartedAt,
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: 'inserted', error: null });
    getDedicatedAccountsMock.mockResolvedValueOnce({
      success: true,
      data: [
        {
          account_number: '7766554499',
          account_name: 'Ogabassey / Late',
          bank: { name: 'Wema Bank', id: 1, slug: 'wema-bank' },
          active: true,
          assigned: true,
          currency: 'NGN',
          updated_at: oldStartedAt,
          split_config: { subaccount: 'ACCT_123' },
        },
      ],
    });

    const res = await handlePayForMeDvaInitialization({
      supabase: { rpc },
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: {
        ...baseContext,
        is_expired: true,
        has_dva_provisioning_fence: true,
      },
      input: baseInput,
      pollDelayMs: 1,
    });

    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({ code: 'LINK_EXPIRED' });
    expect(rpc).toHaveBeenCalledWith(
      'reserve_pay_for_me_paystack_dva',
      expect.objectContaining({ p_account_number: '7766554499' })
    );
    expect(createDedicatedVirtualAccountMock).not.toHaveBeenCalled();
  });

  it('returns 410 LINK_EXPIRED and never provisions a new DVA on an expired link when no fence remains', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({
      data: [{ status: 'ineligible' }],
      error: null,
    });

    const res = await handlePayForMeDvaInitialization({
      supabase: { rpc },
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
      context: {
        ...baseContext,
        is_expired: true,
        has_dva_provisioning_fence: false,
      },
      input: baseInput,
      pollDelayMs: 1,
    });

    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({ code: 'LINK_EXPIRED' });
    expect(getOrCreatePaystackCustomerMock).not.toHaveBeenCalled();
    expect(createDedicatedVirtualAccountMock).not.toHaveBeenCalled();
  });
});
