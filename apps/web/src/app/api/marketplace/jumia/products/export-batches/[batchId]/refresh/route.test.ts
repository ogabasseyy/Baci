import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

type ApiAuthModule = typeof import('@/lib/api-auth');
type MerchantLookupModule = typeof import('@/lib/get-merchant-for-api-request');

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  csrf: vi.fn(),
  merchant: vi.fn(),
  from: vi.fn(),
  maybeSingle: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@/lib/api-auth', async (original) => ({
  ...(await original<ApiAuthModule>()),
  authenticateApiRequest: mocks.auth,
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: mocks.csrf }));
vi.mock('@/lib/get-merchant-for-api-request', async (original) => ({
  ...(await original<MerchantLookupModule>()),
  getMerchantForApiRequest: mocks.merchant,
}));

import { POST } from './route';

const merchantId = '10000000-0000-4000-8000-000000000001';
const batchId = '20000000-0000-4000-8000-000000000002';
const refreshId = '30000000-0000-4000-8000-000000000003';
const scope = { merchantId, refreshId, cursor: null, mode: 'observe' };
const context = { params: Promise.resolve({ batchId }) };
function request(body: unknown) {
  return new NextRequest(
    `http://localhost/api/marketplace/jumia/products/export-batches/${batchId}/refresh`,
    { method: 'POST', body: JSON.stringify(body) }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: mocks.maybeSingle,
  };
  mocks.from.mockReturnValue(query);
  mocks.maybeSingle.mockResolvedValue({ data: { id: batchId }, error: null });
  mocks.auth.mockResolvedValue({
    user: { id: 'user' },
    supabase: { from: mocks.from, rpc: mocks.rpc },
  });
  mocks.csrf.mockResolvedValue({ valid: true });
  mocks.merchant.mockResolvedValue({
    merchantId,
    staffAccess: { isOwner: true },
  });
});

it('rejects an unauthenticated refresh before reading business data', async () => {
  mocks.auth.mockResolvedValueOnce({ error: 'Unauthorized' });
  expect((await POST(request(scope), context)).status).toBe(401);
  expect(mocks.from).not.toHaveBeenCalled();
});

it('rejects both CSRF and attempted caller authority before reading a batch', async () => {
  mocks.csrf.mockResolvedValueOnce({ valid: false });
  expect((await POST(request(scope), context)).status).toBe(403);
  expect(
    (await POST(request({ ...scope, accessToken: 'fake' }), context)).status
  ).toBe(400);
  expect(mocks.from).not.toHaveBeenCalled();
});

it('does not report refresh progress or queue reconciliation without trusted local capability', async () => {
  for (const mode of ['observe', 'reconcile']) {
    const response = await POST(request({ ...scope, mode }), context);
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).not.toHaveProperty('fresh');
  }
});

it('does not substitute an accessible store when the selected one is unavailable', async () => {
  mocks.merchant.mockResolvedValueOnce({
    merchantId: refreshId,
    staffAccess: { isOwner: true },
  });
  expect((await POST(request(scope), context)).status).toBe(404);
  expect(mocks.from).not.toHaveBeenCalled();
});

it('only exposes a receipt returned by the actor-scoped safe GET retry RPC', async () => {
  mocks.rpc.mockResolvedValueOnce({
    data: { batchId, requeued: 1 },
    error: null,
  });
  const response = await POST(
    request({ ...scope, mode: 'retry-preflight' }),
    context
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ batchId, requeued: 1 });
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
    'retry_jumia_export_preflight',
    {
      p_merchant_id: merchantId,
      p_batch_id: batchId,
      p_request_id: refreshId,
    }
  );
});

it.each([
  [{ data: null, error: null }, 409],
  [{ data: { batchId: refreshId, requeued: 3 }, error: null }, 500],
  [{ data: null, error: { message: 'raw database text' } }, 500],
] as const)('does not claim success without an exact retry acknowledgement %#', async (result, status) => {
  mocks.rpc.mockResolvedValueOnce(result);

  const response = await POST(
    request({ ...scope, mode: 'retry-preflight' }),
    context
  );

  expect(response.status).toBe(status);
  expect(await response.json()).not.toHaveProperty('requeued');
});
