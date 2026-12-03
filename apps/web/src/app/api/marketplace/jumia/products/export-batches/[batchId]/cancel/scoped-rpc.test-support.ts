import type { NextRequest } from 'next/server';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

type RouteModule = typeof import('./route');

interface TestContext {
  POST: RouteModule['POST'];
  accessContext: (id: string, canManage: boolean) => unknown;
  batchId: string;
  client: { from: Mock; rpc: Mock };
  merchantId: string;
  mocks: {
    authenticate: Mock;
    merchant: Mock;
    from: Mock;
    rpc: Mock;
    fetch: Mock;
    csrf: Mock;
  };
  otherMerchantId: string;
  params: (id?: string) => Parameters<RouteModule['POST']>[1];
  request: (input?: string) => NextRequest;
  user: { id: string };
}

export function registerScopedRpcTests({
  POST,
  accessContext,
  batchId,
  client,
  merchantId,
  mocks,
  otherMerchantId,
  params,
  request,
  user,
}: TestContext) {
  describe('cancelling whole batch through the scoped RPC', () => {
    const savedResult = {
      batch_id: batchId,
      status: 'cancelled',
      cancelled_items: 3,
    };

    beforeEach(() => {
      vi.resetAllMocks();
      vi.stubGlobal('fetch', mocks.fetch);
      mocks.authenticate.mockResolvedValue({
        user,
        supabase: client,
        error: null,
      });
      mocks.merchant.mockResolvedValue(accessContext(merchantId, true));
      mocks.csrf.mockResolvedValue({ valid: true });
      mocks.rpc.mockResolvedValue({ data: [savedResult], error: null });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      expect(mocks.from).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
    });

    it('passes only the resolved merchant and validated path batch to the cancellation RPC', async () => {
      const response = await POST(request(), params());
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(mocks.merchant).toHaveBeenCalledExactlyOnceWith(client, user.id, {
        requestedMerchantId: merchantId,
      });
      expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
        'cancel_jumia_product_export_batch',
        {
          p_merchant_id: merchantId,
          p_batch_id: batchId,
        }
      );
      expect(await response.json()).toStrictEqual({
        batchId,
        status: 'cancelled',
        cancelledItems: 3,
      });
    });

    it('preserves the cumulative count and saved status after a repeated request', async () => {
      const first = await POST(request(), params());
      const replay = await POST(request(), params());
      expect(first.status).toBe(200);
      expect(replay.status).toBe(200);
      expect(await first.json()).toEqual({
        batchId,
        status: 'cancelled',
        cancelledItems: 3,
      });
      expect(await replay.json()).toEqual({
        batchId,
        status: 'cancelled',
        cancelledItems: 3,
      });
    });

    it.each([
      'Jumia batch not found',
      'Not authorized to access batch',
    ])('does not disclose the reason for a scoped batch denial', async (message) => {
      mocks.rpc.mockResolvedValueOnce({
        data: null,
        error: { code: '42501', message },
      });
      const response = await POST(request(), params());
      expect(response.status).toBe(404);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await response.json()).toEqual({ error: 'Batch not found' });
    });

    it('returns a safe conflict when whole cancellation cannot prove work was unsent', async () => {
      mocks.rpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: '55000',
          message:
            'Jumia batch has attempted or received feed evidence; use cancel-unsent',
        },
      });
      const response = await POST(request(), params());
      expect(response.status).toBe(409);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await response.json()).toEqual({
        error: 'Batch has attempted feed work; use cancel-unsent',
      });
    });

    it.each([
      [
        'unrelated 55000',
        {
          data: null,
          error: { code: '55000', message: 'private SQL state error' },
        },
      ],
      [
        'attempted-work message with the wrong code',
        {
          data: null,
          error: {
            code: 'XX000',
            message:
              'Jumia batch has attempted or received feed evidence; use cancel-unsent',
          },
        },
      ],
      [
        'DB error',
        {
          data: null,
          error: { code: 'XX000', message: 'private SQL diagnostics' },
        },
      ],
      ['no result', { data: null, error: null }],
      ['non-array result', { data: savedResult, error: null }],
      ['empty result', { data: [], error: null }],
      ['multiple rows', { data: [savedResult, savedResult], error: null }],
      [
        'wrong batch ID',
        { data: [{ ...savedResult, batch_id: otherMerchantId }], error: null },
      ],
      [
        'malformed row',
        { data: [{ ...savedResult, cancelled_items: '3' }], error: null },
      ],
    ])('fails closed with a generic error for %s', async (_, result) => {
      mocks.rpc.mockResolvedValueOnce(result);
      const response = await POST(request(), params());
      expect(response.status).toBe(500);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await response.json()).toEqual({
        error: 'Unable to cancel Jumia export batch',
      });
    });

    it('sanitizes a thrown RPC exception', async () => {
      mocks.rpc.mockRejectedValueOnce(new Error('private error'));
      const response = await POST(request(), params());
      expect(response.status).toBe(500);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await response.json()).toEqual({
        error: 'Unable to cancel Jumia export batch',
      });
    });
  });
}
