import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const TEST_PROOF_SECRET = randomBytes(16).toString('hex');
const createDedicatedVirtualAccountMock = vi.fn();

vi.mock('@/env', () => ({
  getSupabaseServiceRoleKey: () => TEST_PROOF_SECRET,
}));

vi.mock('@/lib/agentic/paystack', () => ({
  createDedicatedVirtualAccount: (...args: unknown[]) =>
    createDedicatedVirtualAccountMock(...args),
}));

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
    expect(createDedicatedVirtualAccountMock).not.toHaveBeenCalled();
    expect(await res.json()).toMatchObject({
      success: true,
      dva: { account_number: '9911223344', bank_name: 'Wema Bank' },
    });
  });

  it('releases the order provisioning claim if Paystack DVA creation throws', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [{ status: 'claimed' }],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [{ status: 'released' }],
        error: null,
      });
    createDedicatedVirtualAccountMock.mockRejectedValueOnce(
      new Error('Paystack upstream 502')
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
    ).rejects.toThrow('Paystack upstream 502');

    expect(rpc).toHaveBeenNthCalledWith(
      2,
      'claim_pay_for_me_dva_provisioning',
      expect.objectContaining({ p_release: true })
    );
  });

  it('returns 409 ORDER_NOT_PAYABLE without exposing DVA when order cancels before reserve', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ status: 'claimed' }], error: null })
      .mockResolvedValueOnce({ data: 'ineligible', error: null })
      .mockResolvedValueOnce({ data: [{ status: 'released' }], error: null });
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

  it('bounds Paystack DVA provisioning with an AbortSignal and keeps the lease locked on timeout', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ status: 'claimed' }], error: null });
    createDedicatedVirtualAccountMock.mockImplementationOnce(
      (_customer: unknown, options: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        })
    );

    await expect(
      handlePayForMeDvaInitialization({
        supabase: { rpc },
        merchantSlug: 'ogabassey',
        token: VALID_TOKEN,
        context: baseContext,
        input: baseInput,
        pollDelayMs: 1,
        provisionTimeoutMs: 15,
      })
    ).rejects.toThrow();

    expect(createDedicatedVirtualAccountMock).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
