import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  return new NextRequest(`${path}${search}`);
}

describe('export batch list GET rejects without business I/O', () => {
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

    expect((await GET(request(''))).status).toBe(401);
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
    ['invalid cursor', `?merchantId=${merchantId}&cursor=not-a-cursor`],
  ])('rejects %s before merchant resolution', async (_, search) => {
    expect((await GET(request(search))).status).toBe(400);
    expect(mocks.merchant).not.toHaveBeenCalled();
  });

  it('does not substitute a default store when the selected store is inaccessible', async () => {
    mocks.merchant.mockResolvedValueOnce(null);
    expect((await GET(request())).status).toBe(404);
    expect(mocks.merchant).toHaveBeenCalledExactlyOnceWith(client, user.id, {
      requestedMerchantId: merchantId,
    });
  });

  it('refuses a different resolved store despite manage permission there', async () => {
    mocks.merchant.mockResolvedValueOnce(accessContext(otherMerchantId, true));
    const response = await GET(request());
    expect([403, 404]).toContain(response.status);
  });

  it('denies staff who can view integrations but cannot manage them', async () => {
    mocks.merchant.mockResolvedValueOnce(accessContext(merchantId, false));
    expect((await GET(request())).status).toBe(403);
  });
});

describe('export batch list GET reads cached history', () => {
  const batchId = '30000000-0000-4000-8000-000000000003';
  const previousBatchId = '30000000-0000-4000-8000-000000000004';
  const nextBatchId = '30000000-0000-4000-8000-000000000002';
  const integrationId = '40000000-0000-4000-8000-000000000004';
  const createdAt = '2026-12-02T21:00:00.123456+00:00';
  const updatedAt = '2026-12-02T21:00:01.234567+00:00';
  const savedBatch = {
    id: batchId,
    status: 'submission_unknown',
    total_items: 3,
    cancelled_items: 1,
    business_client_code: 'client-ng',
    country_code: 'NG',
    integration_id: integrationId,
    created_at: createdAt,
    updated_at: updatedAt,
  };
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    or: vi.fn(),
    limit: vi.fn(),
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
    mocks.from.mockReturnValue(query);
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.order.mockReturnValue(query);
    query.or.mockReturnValue(query);
    query.limit.mockResolvedValue({ data: [savedBatch], error: null });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('reads only approved columns for the selected merchant on the scoped client', async () => {
    query.limit.mockResolvedValueOnce({
      data: [{ ...savedBatch, request_contract: { private: true } }],
      error: null,
    });

    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith(
      'jumia_product_export_batches'
    );
    expect(query.select).toHaveBeenCalledOnce();
    expect(
      query.select.mock.calls[0]?.[0]
        .split(',')
        .map((column: string) => column.trim())
    ).toEqual([
      'id',
      'status',
      'total_items',
      'cancelled_items',
      'business_client_code',
      'country_code',
      'integration_id',
      'created_at',
      'updated_at',
    ]);
    expect(query.eq).toHaveBeenCalledExactlyOnceWith('merchant_id', merchantId);
    expect(query.order.mock.calls).toEqual([
      ['created_at', { ascending: false }],
      ['id', { ascending: false }],
    ]);
    expect(query.or).not.toHaveBeenCalled();
    expect(query.limit).toHaveBeenCalledExactlyOnceWith(26);
    expect(await response.json()).toStrictEqual({
      batches: [
        {
          id: batchId,
          status: 'submission_unknown',
          totalItems: 3,
          cancelledItems: 1,
          businessClientCode: 'client-ng',
          countryCode: 'NG',
          integrationId,
          createdAt,
          updatedAt,
        },
      ],
      nextCursor: null,
    });
  });

  it('returns an empty terminal page when the database has no saved batches', async () => {
    query.limit.mockResolvedValueOnce({ data: [], error: null });

    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ batches: [], nextCursor: null });
  });

  it('uses descending keyset tie-breaks and emits the last visible row as the next cursor', async () => {
    const cursor = Buffer.from(
      JSON.stringify([1, 'list', merchantId, createdAt, previousBatchId])
    ).toString('base64url');
    query.limit.mockResolvedValueOnce({
      data: [savedBatch, { ...savedBatch, id: nextBatchId }],
      error: null,
    });

    const response = await GET(
      request(`?merchantId=${merchantId}&limit=1&cursor=${cursor}`)
    );
    expect(response.status).toBe(200);
    expect(query.eq).toHaveBeenCalledExactlyOnceWith('merchant_id', merchantId);
    expect(query.or).toHaveBeenCalledExactlyOnceWith(
      `created_at.lt."${createdAt}",and(created_at.eq."${createdAt}",id.lt."${previousBatchId}")`
    );
    expect(query.limit).toHaveBeenCalledExactlyOnceWith(2);
    const body = await response.json();
    expect(body.batches).toMatchObject([{ id: batchId }]);
    expect(
      JSON.parse(Buffer.from(body.nextCursor, 'base64url').toString('utf8'))
    ).toEqual([1, 'list', merchantId, createdAt, batchId]);
  });

  it.each([
    ['absent data', null],
    ['non-array data', { id: batchId }],
    ['a malformed row', [{ ...savedBatch, status: 'unsupported-status' }]],
    ['over-limit data', Array.from({ length: 27 }, () => savedBatch)],
  ])('fails closed when the database returns %s', async (_, data) => {
    query.limit.mockResolvedValueOnce({ data, error: null });

    const response = await GET(request());
    expect(response.status).toBe(500);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      error: 'Unable to load Jumia export batches',
    });
  });

  it('does not disclose database diagnostics', async () => {
    query.limit.mockResolvedValueOnce({
      data: null,
      error: {
        message: 'private SQL message',
        details: 'private DB diagnostics',
      },
    });

    const response = await GET(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Unable to load Jumia export batches',
    });
  });
});
