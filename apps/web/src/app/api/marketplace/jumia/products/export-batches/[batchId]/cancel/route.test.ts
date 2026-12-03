import { NextRequest, NextResponse } from 'next/server';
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
  csrf: vi.fn(),
}));

vi.mock('@/lib/api-auth', async (importOriginal) => ({
  ...(await importOriginal<ApiAuthModule>()),
  authenticateApiRequest: mocks.authenticate,
}));
vi.mock('@/lib/get-merchant-for-api-request', async (importOriginal) => ({
  ...(await importOriginal<MerchantForApiRequestModule>()),
  getMerchantForApiRequest: mocks.merchant,
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: mocks.csrf }));

import { POST } from './route';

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

function request(body = JSON.stringify({ merchantId })) {
  return new NextRequest(`${path}/${batchId}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
}

function params(id = batchId) {
  return { params: Promise.resolve({ batchId: id }) };
}

describe('whole export batch cancellation POST rejects without business I/O', () => {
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

    const response = await POST(request('{'), params());
    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.csrf).not.toHaveBeenCalled();
    expect(mocks.merchant).not.toHaveBeenCalled();
  });

  it('rejects a write without CSRF before parsing or resolving the merchant', async () => {
    const requests = request('{');
    mocks.csrf.mockResolvedValueOnce({
      valid: false,
      response: NextResponse.json(
        { error: 'Invalid CSRF token' },
        {
          status: 403,
          statusText: 'CSRF blocked',
          headers: {
            'X-Caller-Action': 'reload',
            'Cache-Control': 'public, max-age=60',
          },
        }
      ),
    });

    const response = await POST(requests, params());
    expect(response.status).toBe(403);
    expect(response.statusText).toBe('CSRF blocked');
    expect(response.headers.get('X-Caller-Action')).toBe('reload');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ error: 'Invalid CSRF token' });
    expect(mocks.csrf).toHaveBeenCalledWith(requests);
    expect(mocks.merchant).not.toHaveBeenCalled();
  });

  it('fails closed when CSRF denies without a custom response', async () => {
    mocks.csrf.mockResolvedValueOnce({ valid: false });
    const response = await POST(request(), params());
    expect(response.status).toBe(403);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.merchant).not.toHaveBeenCalled();
  });

  it.each([
    ['malformed JSON', '{'],
    ['missing merchant', '{}'],
    ['invalid merchant UUID', JSON.stringify({ merchantId: 'invalid' })],
    ['item IDs', JSON.stringify({ merchantId, itemIds: [batchId] })],
    ['body batch ID', JSON.stringify({ merchantId, batchId })],
    ['attempt status', JSON.stringify({ merchantId, attempted: false })],
  ])('rejects %s before merchant resolution', async (_, body) => {
    expect((await POST(request(body), params())).status).toBe(400);
    expect(mocks.merchant).not.toHaveBeenCalled();
  });

  it('rejects an invalid path batch UUID before merchant resolution', async () => {
    expect((await POST(request(), params('invalid'))).status).toBe(400);
    expect(mocks.merchant).not.toHaveBeenCalled();
  });

  it('does not substitute a default store when the selected store is inaccessible', async () => {
    mocks.merchant.mockResolvedValueOnce(null);
    expect((await POST(request(), params())).status).toBe(404);
    expect(mocks.merchant).toHaveBeenCalledExactlyOnceWith(client, user.id, {
      requestedMerchantId: merchantId,
    });
  });

  it('refuses a different resolved store despite manage permission there', async () => {
    mocks.merchant.mockResolvedValueOnce(accessContext(otherMerchantId, true));
    const response = await POST(request(), params());
    expect(response.status).toBe(404);
  });

  it('denies staff who can view integrations but cannot manage them', async () => {
    mocks.merchant.mockResolvedValueOnce(accessContext(merchantId, false));
    expect((await POST(request(), params())).status).toBe(403);
  });
});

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
