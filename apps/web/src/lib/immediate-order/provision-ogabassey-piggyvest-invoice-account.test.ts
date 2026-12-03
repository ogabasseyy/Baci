import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { PiggyvestApiError } from '@/lib/piggyvest/client';

const mocks = vi.hoisted(() => ({
  getPiggyvestApiConfig: vi.fn(),
  getSupabaseServiceRoleKey: vi.fn(),
  isPiggyvestKilled: vi.fn(),
  reservePiggyvestDisposableAccount: vi.fn(),
}));

vi.mock('@/env', () => ({
  getPiggyvestApiConfig: mocks.getPiggyvestApiConfig,
  getSupabaseServiceRoleKey: mocks.getSupabaseServiceRoleKey,
}));
vi.mock('@/lib/piggyvest/piggyvest-kill-switch', () => ({
  isPiggyvestKilled: mocks.isPiggyvestKilled,
}));
vi.mock('@/lib/piggyvest/wallet-funding', () => ({
  reservePiggyvestDisposableAccount: mocks.reservePiggyvestDisposableAccount,
}));

import { provisionOgabasseyPiggyvestInvoiceAccount } from './provision-ogabassey-piggyvest-invoice-account';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'track-token-123';
const CONFIG = { apiKey: 'pk_test', baseUrl: 'https://api.piggyvest.test' };

describe('provisionOgabasseyPiggyvestInvoiceAccount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isPiggyvestKilled.mockReturnValue(false);
    mocks.getPiggyvestApiConfig.mockReturnValue(CONFIG);
    mocks.getSupabaseServiceRoleKey.mockReturnValue('test-service-role-secret');
    mocks.reservePiggyvestDisposableAccount.mockResolvedValue({
      reference: 'BACI-PVINV-ABC',
      account_details: {
        account_number: '9999999999',
        account_name: 'Unverified',
        bank_name: 'Pocket',
      },
    });
  });

  it('falls back immediately for non-Ogabassey merchants without calling RPC', async () => {
    const rpc = vi.fn();
    const result = await provisionOgabasseyPiggyvestInvoiceAccount({
      supabase: { rpc },
      merchantId: '22222222-2222-4222-8222-222222222222',
      orderId: ORDER_ID,
      trackingToken: TOKEN,
    });

    expect(result).toEqual({ outcome: 'fallback' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('falls back when kill switch is active or config is missing', async () => {
    const rpc = vi.fn();
    mocks.isPiggyvestKilled.mockReturnValueOnce(true);
    expect(
      await provisionOgabasseyPiggyvestInvoiceAccount({
        supabase: { rpc },
        merchantId: OGABASSEY_MERCHANT_ID,
        orderId: ORDER_ID,
        trackingToken: TOKEN,
      })
    ).toEqual({ outcome: 'fallback' });

    mocks.getPiggyvestApiConfig.mockReturnValueOnce(null);
    expect(
      await provisionOgabasseyPiggyvestInvoiceAccount({
        supabase: { rpc },
        merchantId: OGABASSEY_MERCHANT_ID,
        orderId: ORDER_ID,
        trackingToken: TOKEN,
      })
    ).toEqual({ outcome: 'fallback' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('falls back when order is ineligible (e.g. prepaid GIGL shipping)', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { outcome: 'ineligible', reason: 'shipping_funding' },
      error: null,
    });
    const result = await provisionOgabasseyPiggyvestInvoiceAccount({
      supabase: { rpc },
      merchantId: OGABASSEY_MERCHANT_ID,
      orderId: ORDER_ID,
      trackingToken: TOKEN,
    });

    expect(result).toEqual({ outcome: 'fallback' });
    expect(mocks.reservePiggyvestDisposableAccount).not.toHaveBeenCalled();
  });

  it('preserves payment_received guard without falling back to Paystack DVA', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { outcome: 'ineligible', reason: 'payment_received' },
      error: null,
    });
    const result = await provisionOgabasseyPiggyvestInvoiceAccount({
      supabase: { rpc },
      merchantId: OGABASSEY_MERCHANT_ID,
      orderId: ORDER_ID,
      trackingToken: TOKEN,
    });

    expect(result).toEqual({ outcome: 'payment_received' });
    expect(mocks.reservePiggyvestDisposableAccount).not.toHaveBeenCalled();
  });

  it('reserves a 72h disposable account and polls the same order proof and reference', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          outcome: 'created',
          reference: 'BACI-PVINV-123456',
          amount_kobo: 258000,
          expiry_minutes: 4320,
          wallet_id: '01KANDA7A3TBX63MW1HXH7CPRF',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { status: 'pending' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          status: 'active',
          account_number: '8012345678',
          bank_name: 'Pocket',
          account_name: 'Ogabassey Services/Ogabassey',
          expires_at: '2026-12-06T03:00:00.000Z',
        },
        error: null,
      });

    const result = await provisionOgabasseyPiggyvestInvoiceAccount({
      supabase: { rpc },
      merchantId: OGABASSEY_MERCHANT_ID,
      orderId: ORDER_ID,
      trackingToken: TOKEN,
      pollAttempts: 3,
      pollIntervalMs: 0,
      sleep: async () => {},
    });

    expect(rpc).toHaveBeenNthCalledWith(
      1,
      'request_storefront_piggyvest_invoice_account',
      {
        p_order_id: ORDER_ID,
        p_tracking_token: TOKEN,
        p_worker_proof: expect.objectContaining({
          version: 'storefront-piggyvest-invoice:v1',
          scope: 'request',
          order_id: ORDER_ID,
          tracking_token: TOKEN,
          reference: '',
          signature: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      }
    );
    expect(rpc).toHaveBeenNthCalledWith(
      2,
      'get_storefront_piggyvest_invoice_account_status',
      {
        p_order_id: ORDER_ID,
        p_tracking_token: TOKEN,
        p_reference: 'BACI-PVINV-123456',
      }
    );
    expect(rpc).toHaveBeenNthCalledWith(
      3,
      'get_storefront_piggyvest_invoice_account_status',
      {
        p_order_id: ORDER_ID,
        p_tracking_token: TOKEN,
        p_reference: 'BACI-PVINV-123456',
      }
    );
    expect(mocks.reservePiggyvestDisposableAccount).toHaveBeenCalledWith(
      CONFIG,
      {
        walletId: '01KANDA7A3TBX63MW1HXH7CPRF',
        name: 'Ogabassey',
        expiryMinutes: 4320,
        expectedAmountKobo: 258000,
        reference: 'BACI-PVINV-123456',
        paymentPolicy: 'EXACT_ONLY',
      }
    );
    expect(result).toEqual({
      outcome: 'active',
      virtualAccount: {
        account_number: '8012345678',
        bank_name: 'Pocket',
        account_name: 'Ogabassey Services/Ogabassey',
      },
      expiresAt: '2026-12-06T03:00:00.000Z',
    });
  });

  it('returns pending without fallback when webhook has not arrived within poll window', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          outcome: 'pending',
          reference: 'BACI-PVINV-INFLIGHT',
        },
        error: null,
      })
      .mockResolvedValue({ data: { status: 'pending' }, error: null });

    const result = await provisionOgabasseyPiggyvestInvoiceAccount({
      supabase: { rpc },
      merchantId: OGABASSEY_MERCHANT_ID,
      orderId: ORDER_ID,
      trackingToken: TOKEN,
      pollAttempts: 2,
      pollIntervalMs: 0,
      sleep: async () => {},
    });

    expect(result).toEqual({ outcome: 'pending' });
    expect(rpc).toHaveBeenNthCalledWith(
      2,
      'get_storefront_piggyvest_invoice_account_status',
      {
        p_order_id: ORDER_ID,
        p_tracking_token: TOKEN,
        p_reference: 'BACI-PVINV-INFLIGHT',
      }
    );
  });

  it('marks request failed with worker proof on definite refusal, keeps pending if closure fails, and keeps pending on network error', async () => {
    const rpcDeclined = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          outcome: 'created',
          reference: 'BACI-PVINV-DECLINED',
          amount_kobo: 258000,
          expiry_minutes: 4320,
          wallet_id: '01KANDA7A3TBX63MW1HXH7CPRF',
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: true, error: null });

    mocks.reservePiggyvestDisposableAccount.mockRejectedValueOnce(
      new PiggyvestApiError('PIGGYVEST_REQUEST_ERROR', 'declined', 422, true)
    );

    const declinedResult = await provisionOgabasseyPiggyvestInvoiceAccount({
      supabase: { rpc: rpcDeclined },
      merchantId: OGABASSEY_MERCHANT_ID,
      orderId: ORDER_ID,
      trackingToken: TOKEN,
    });

    expect(declinedResult).toEqual({ outcome: 'fallback' });
    expect(rpcDeclined).toHaveBeenCalledWith(
      'fail_storefront_piggyvest_invoice_account_request',
      {
        p_order_id: ORDER_ID,
        p_tracking_token: TOKEN,
        p_reference: 'BACI-PVINV-DECLINED',
        p_worker_proof: expect.objectContaining({
          version: 'storefront-piggyvest-invoice:v1',
          scope: 'fail',
          order_id: ORDER_ID,
          tracking_token: TOKEN,
          reference: 'BACI-PVINV-DECLINED',
          signature: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      }
    );

    const rpcCloseFailed = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          outcome: 'created',
          reference: 'BACI-PVINV-STUCK',
          amount_kobo: 258000,
          expiry_minutes: 4320,
          wallet_id: '01KANDA7A3TBX63MW1HXH7CPRF',
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: { status: 'pending' }, error: null });

    mocks.reservePiggyvestDisposableAccount.mockRejectedValueOnce(
      new PiggyvestApiError('PIGGYVEST_REQUEST_ERROR', 'declined', 422, true)
    );

    const closeFailedResult = await provisionOgabasseyPiggyvestInvoiceAccount({
      supabase: { rpc: rpcCloseFailed },
      merchantId: OGABASSEY_MERCHANT_ID,
      orderId: ORDER_ID,
      trackingToken: TOKEN,
    });
    expect(closeFailedResult).toEqual({ outcome: 'pending' });

    const rpcTimeout = vi.fn().mockResolvedValueOnce({
      data: {
        outcome: 'created',
        reference: 'BACI-PVINV-TIMEOUT',
        amount_kobo: 258000,
        expiry_minutes: 4320,
        wallet_id: '01KANDA7A3TBX63MW1HXH7CPRF',
      },
      error: null,
    });
    mocks.reservePiggyvestDisposableAccount.mockRejectedValueOnce(
      new PiggyvestApiError('PIGGYVEST_NETWORK_ERROR', 'timed out')
    );

    const timeoutResult = await provisionOgabasseyPiggyvestInvoiceAccount({
      supabase: { rpc: rpcTimeout },
      merchantId: OGABASSEY_MERCHANT_ID,
      orderId: ORDER_ID,
      trackingToken: TOKEN,
    });

    expect(timeoutResult).toEqual({ outcome: 'pending' });
    expect(rpcTimeout).toHaveBeenCalledTimes(1);
  });
});
