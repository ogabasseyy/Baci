import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  csrf: vi.fn(),
  merchant: vi.fn(),
  access: vi.fn(),
  permission: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: mocks.authenticate,
  hasPermission: mocks.permission,
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: mocks.csrf }));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: mocks.merchant,
  toUserAccess: mocks.access,
}));

const merchantId = '50000000-0000-4000-8000-000000000001';
const body = {
  integrationId: '50000000-0000-4000-8000-000000000002',
  mappingId: '50000000-0000-4000-8000-000000000003',
  idempotencyKey: 'manual-price-1',
  operation: 'price',
} as const;
const requestId = '50000000-0000-4000-8000-000000000004';
function post(value: unknown = body) {
  return POST(
    new NextRequest(
      'https://dashboard.test/api/marketplace/jumia/products/manual-price',
      {
        method: 'POST',
        body: JSON.stringify(value),
      }
    )
  );
}

describe('manual Jumia price intent', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.csrf.mockResolvedValue({ valid: true });
    mocks.authenticate.mockResolvedValue({
      user: { id: 'user' },
      supabase: { rpc: mocks.rpc },
    });
    mocks.merchant.mockResolvedValue({ merchantId });
    mocks.permission.mockReturnValue(true);
    mocks.rpc.mockResolvedValue({
      data: [{ request_id: requestId, status: 'queued', replayed: false }],
      error: null,
    });
  });

  it('creates exactly one intent on the authenticated client, without provider access', async () => {
    const result = await post();
    expect(result.status).toBe(202);
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await result.json()).toEqual({ requestId, status: 'queued' });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'create_jumia_product_update_request',
      {
        p_merchant_id: merchantId,
        p_integration_id: body.integrationId,
        p_mapping_id: body.mappingId,
        p_idempotency_key: body.idempotencyKey,
        p_operation: 'price',
      }
    );
  });

  it('returns the persisted state for a replay rather than requeuing it', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        { request_id: requestId, status: 'submission_unknown', replayed: true },
      ],
      error: null,
    });
    const result = await post();
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({
      requestId,
      status: 'submission_unknown',
    });
  });

  it.each([
    { ...body, price: 50 },
    { ...body, approved: true },
    { ...body, merchantId },
    { ...body, operation: 'stock' },
    { ...body, mappingId: [body.mappingId] },
    { integrationId: body.integrationId },
  ])('rejects untrusted or unscoped inputs (%j) before tenant access', async (bad) => {
    expect((await post(bad)).status).toBe(400);
    expect(mocks.merchant).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('requires CSRF, authentication and merchant permission before the RPC', async () => {
    mocks.csrf.mockResolvedValueOnce({ valid: false });
    expect((await post()).status).toBe(403);
    mocks.authenticate.mockResolvedValueOnce({ error: true });
    expect((await post()).status).toBe(401);
    mocks.permission.mockReturnValueOnce(false);
    expect((await post()).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['42501', 403],
    ['P0002', 404],
    ['23505', 409],
    ['55000', 503],
    ['XX000', 500],
  ])('maps SQLSTATE %s to %i without exposing SQL details', async (code, status) => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code, message: 'private details' },
    });
    const result = await post();
    expect(result.status).toBe(status);
    expect(JSON.stringify(await result.json())).not.toContain(
      'private details'
    );
  });
});
