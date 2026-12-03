import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

type ApiAuthModule = typeof import('@/lib/api-auth');
type MerchantForApiRequestModule =
  typeof import('@/lib/get-merchant-for-api-request');

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  merchant: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/api-auth', async (importOriginal) => ({
  ...(await importOriginal<ApiAuthModule>()),
  authenticateApiRequest: mocks.authenticate,
}));
vi.mock('@/lib/get-merchant-for-api-request', async (importOriginal) => ({
  ...(await importOriginal<MerchantForApiRequestModule>()),
  getMerchantForApiRequest: mocks.merchant,
}));

import { createCancelBatchHandler } from './cancel-batch';

const merchantId = '10000000-0000-4000-8000-000000000001';
const batchId = '30000000-0000-4000-8000-000000000003';
const csrfToken = 'fixture-csrf-token';
const client = { rpc: mocks.rpc };
const context = { params: Promise.resolve({ batchId }) };

function request(
  csrfHeader = csrfToken,
  body = JSON.stringify({ merchantId })
) {
  return new NextRequest(
    `https://example.test/api/marketplace/jumia/products/export-batches/${batchId}/cancel`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `csrf-token=${csrfToken}`,
        'x-csrf-token': csrfHeader,
      },
      body,
    }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authenticate.mockResolvedValue({
    user: { id: 'authenticated-user' },
    supabase: client,
    error: null,
  });
  mocks.merchant.mockResolvedValue({
    merchantId,
    staffAccess: {
      isStaff: false,
      isOwner: true,
      role: null,
      permissions: { full_access: { all: true } },
    },
  });
});

it.each([
  ['whole', 'cancel_jumia_product_export_batch', 'cancelled'],
  [
    'unsent',
    'cancel_unsent_jumia_product_export_batch_items',
    'submission_unknown',
  ],
] as const)('routes %s cancellation through its scoped RPC', async (mode, rpc, status) => {
  mocks.rpc.mockResolvedValueOnce({
    data: [
      {
        batch_id: batchId,
        status,
        cancelled_items: 7,
        request_fingerprint: 'internal-fixture',
      },
    ],
    error: null,
  });

  const response = await createCancelBatchHandler(mode)(request(), context);

  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(rpc, {
    p_merchant_id: merchantId,
    p_batch_id: batchId,
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toStrictEqual({
    batchId,
    status,
    cancelledItems: 7,
  });
});

it('rejects a mismatched CSRF token before consuming the body or calling the RPC', async () => {
  const input = request('other-csrf-token', '{');

  const response = await createCancelBatchHandler('whole')(input, context);

  expect(response.status).toBe(403);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(input.bodyUsed).toBe(false);
  expect(mocks.merchant).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('does not return a cancellation result when the RPC also reports an error', async () => {
  mocks.rpc.mockResolvedValueOnce({
    data: [{ batch_id: batchId, status: 'cancelled', cancelled_items: 7 }],
    error: { code: 'XX000', message: 'private diagnostic fixture' },
  });

  const response = await createCancelBatchHandler('unsent')(request(), context);

  expect(response.status).toBe(500);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toStrictEqual({
    error: 'Unable to cancel Jumia export batch',
  });
});
