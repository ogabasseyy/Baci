import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('provisionOgabasseyPiggyvestInvoiceAccount reservation failures', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('OGABASSEY_CHECKOUT_PIGGYVEST_INVOICE_ENABLED', 'true');
    mocks.isPiggyvestKilled.mockReturnValue(false);
    mocks.getPiggyvestApiConfig.mockReturnValue(CONFIG);
    mocks.getSupabaseServiceRoleKey.mockReturnValue('test-service-role-secret');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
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
