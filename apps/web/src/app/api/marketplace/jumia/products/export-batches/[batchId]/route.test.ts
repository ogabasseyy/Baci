import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerCachedStreamTests } from './cached-stream.test-support';

type ApiAuthModule = typeof import('@/lib/api-auth');
type MerchantForApiRequestModule =
  typeof import('@/lib/get-merchant-for-api-request');

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  merchant: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('@/lib/api-auth', async (importOriginal) => ({
  ...(await importOriginal<ApiAuthModule>()),
  authenticateApiRequest: mocks.authenticate,
}));
vi.mock('@/lib/get-merchant-for-api-request', async (importOriginal) => ({
  ...(await importOriginal<MerchantForApiRequestModule>()),
  getMerchantForApiRequest: mocks.merchant,
}));

import { GET } from './route';

const merchantId = '10000000-0000-4000-8000-000000000001';
const otherMerchantId = '20000000-0000-4000-8000-000000000002';
const batchId = '30000000-0000-4000-8000-000000000003';
const path = 'http://localhost/api/marketplace/jumia/products/export-batches';
const client = { from: mocks.from, rpc: mocks.rpc };
const user = { id: 'authenticated-user' };

function accessContext(id: string, canManage: boolean) {
  return {
    merchantId: id,
    staffAccess: {
      isStaff: true,
      isOwner: false,
      role: null,
      permissions: { integrations: { view: true, manage: canManage } },
    },
  };
}

function request(search = `?merchantId=${merchantId}`) {
  return new NextRequest(`${path}/${batchId}${search}`);
}

function params(id = batchId) {
  return { params: Promise.resolve({ batchId: id }) };
}

describe('export batch detail GET rejects without business I/O', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('fetch', mocks.fetch);
    mocks.authenticate.mockResolvedValue({
      user,
      supabase: client,
      error: null,
    });
    mocks.merchant.mockResolvedValue(accessContext(merchantId, true));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('authenticates before checking an invalid request', async () => {
    mocks.authenticate.mockResolvedValueOnce({
      error: 'Unauthorized',
      user: null,
      supabase: null,
    });

    expect((await GET(request(''), params())).status).toBe(401);
    expect(mocks.merchant).not.toHaveBeenCalled();
  });

  it.each([
    ['missing merchant', ''],
    ['invalid merchant UUID', '?merchantId=invalid'],
    [
      'duplicate merchant',
      `?merchantId=${merchantId}&merchantId=${merchantId}`,
    ],
    ['invalid limit', `?merchantId=${merchantId}&limit=51`],
    ['invalid section', `?merchantId=${merchantId}&section=both`],
    [
      'duplicate section',
      `?merchantId=${merchantId}&section=feeds&section=feeds`,
    ],
    ['malformed cursor', `?merchantId=${merchantId}&cursor=not-a-cursor`],
  ])('rejects %s before merchant resolution', async (_, search) => {
    expect((await GET(request(search), params())).status).toBe(400);
    expect(mocks.merchant).not.toHaveBeenCalled();
  });

  it('rejects an invalid path batch UUID before merchant resolution', async () => {
    expect((await GET(request(), params('invalid'))).status).toBe(400);
    expect(mocks.merchant).not.toHaveBeenCalled();
  });

  it('does not substitute a default store when the selected store is inaccessible', async () => {
    mocks.merchant.mockResolvedValueOnce(null);
    expect((await GET(request(), params())).status).toBe(404);
    expect(mocks.merchant).toHaveBeenCalledExactlyOnceWith(client, user.id, {
      requestedMerchantId: merchantId,
    });
  });

  it('refuses a different resolved store despite manage permission there', async () => {
    mocks.merchant.mockResolvedValueOnce(accessContext(otherMerchantId, true));
    const response = await GET(request(), params());
    expect([403, 404]).toContain(response.status);
  });

  it('denies staff who can view integrations but cannot manage them', async () => {
    mocks.merchant.mockResolvedValueOnce(accessContext(merchantId, false));
    expect((await GET(request(), params())).status).toBe(403);
  });
});

registerCachedStreamTests({
  GET,
  accessContext,
  batchId,
  client,
  merchantId,
  mocks,
  params,
  request,
  user,
});
