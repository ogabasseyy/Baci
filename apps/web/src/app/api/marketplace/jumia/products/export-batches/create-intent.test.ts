import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createJumiaBatchIntentDigest } from '@/lib/jumia/jumia-batch-intent-digest';
import { createBatchIntentHandler } from './create-intent';
import * as route from './route';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  csrf: vi.fn(),
  merchant: vi.fn(),
  feature: vi.fn(),
  rpc: vi.fn(),
  fetch: vi.fn(),
  resolve: vi.fn(),
}));

vi.mock('@/lib/api-auth', async () => ({
  ...(await import('@/lib/api-permissions')),
  authenticateApiRequest: mocks.auth,
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: mocks.csrf }));
type MerchantResolverModule =
  typeof import('@/lib/get-merchant-for-api-request');
vi.mock('@/lib/get-merchant-for-api-request', async (original) => ({
  ...(await original<MerchantResolverModule>()),
  getMerchantForApiRequest: mocks.merchant,
}));
vi.mock('@/lib/merchant-feature-gates', () => ({
  getMerchantFeatureAccess: mocks.feature,
}));

const merchantId = '10000000-0000-4000-8000-000000000001';
const selectionId = '20000000-0000-4000-8000-000000000002';
const integrationId = '30000000-0000-4000-8000-000000000003';
const sourceCategoryId = '40000000-0000-4000-8000-000000000004';
const productId = '50000000-0000-4000-8000-000000000005';
const batchId = '60000000-0000-4000-8000-000000000006';
const otherId = '70000000-0000-4000-8000-000000000007';
const userId = '80000000-0000-4000-8000-000000000008';
const sourceVersion = 'a'.repeat(64);
const idempotencyKey = 'save-selection-1';
const references = { merchantId, selectionId, integrationId, sourceCategoryId };
const intent = {
  ...references,
  businessClientCode: 'client-ng',
  productIds: [productId],
  sourceVersions: [{ productId, sourceVersion }],
  items: [
    {
      productId,
      variantId: null,
      parentSku: 'gaming-parent',
      sellerSku: 'gaming-parent',
      jumiaCategoryCode: '1234',
      mappingIntent: {},
    },
  ],
};
const evidence = {
  scope: 'exact-selection',
  shopId: 'Shop-42',
  countryCode: 'NG',
  selectionProductCount: 1,
  selectionItemCount: 1,
  intent,
} as const;
const digest = createJumiaBatchIntentDigest(evidence);
const body = { ...references, digest, idempotencyKey };
const proof = {
  ...evidence,
  expiresAt: '2099-01-01T00:00:00Z',
  digest,
};
const row = {
  batch_id: batchId,
  status: 'preflight',
  total_items: 1,
  replayed: false,
};
const client = { rpc: mocks.rpc };
const path = 'http://localhost/api/marketplace/jumia/products/export-batches';

function request(input: unknown = body) {
  return new NextRequest(path, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

function merchant(canManage: boolean, id = merchantId) {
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

const handler = createBatchIntentHandler(mocks.resolve);

function expectStatus(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
}

describe('staged Jumia export batch intent', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('fetch', mocks.fetch);
    mocks.auth.mockResolvedValue({ user: { id: userId }, supabase: client });
    mocks.csrf.mockResolvedValue({ valid: true });
    mocks.merchant.mockResolvedValue(merchant(true));
    mocks.feature.mockResolvedValue({ allowed: true, error: null });
    mocks.resolve.mockResolvedValue(proof);
    mocks.rpc.mockResolvedValue({ data: [row], error: null });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('does not mount the legacy staged factory at the verified POST', () => {
    expect(route.POST).not.toBe(createBatchIntentHandler);
    expect(route.POST.name).toBe('handoffJumiaBatch');
  });

  it('even an accidentally constructed handler fails closed without a resolver', async () => {
    expectStatus(await createBatchIntentHandler()(request()), 503);
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('records only the exact trusted intent on the authenticated client', async () => {
    const response = await handler(request());
    expectStatus(response, 201);
    expect(await response.json()).toEqual({
      batchId,
      status: 'preflight',
      totalItems: 1,
      replayed: false,
    });
    expect(mocks.resolve).toHaveBeenCalledExactlyOnceWith(client, references);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'create_jumia_product_export_batch_intent',
      { p_intent: { ...intent, idempotencyKey } }
    );
  });

  it.each([
    ['caller shop', request({ ...body, shopId: 'Injected-Shop' }), 400],
    [
      'malformed JSON',
      new NextRequest(path, { method: 'POST', body: '{' }),
      400,
    ],
    [
      'oversized body without Content-Length',
      request({ ...body, payload: 'x'.repeat(4096) }),
      413,
    ],
  ] as const)('rejects %s before business access', async (_, input, status) => {
    expectStatus(await handler(input), status);
    expect(mocks.merchant).not.toHaveBeenCalled();
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['expired', { ...proof, expiresAt: '2000-01-01T00:00:00Z' }],
    ['page-only', { ...proof, scope: 'page' }],
    ['partial selection', { ...proof, selectionProductCount: 2 }],
    ['partial variants', { ...proof, selectionItemCount: 2 }],
    ['missing', null],
  ])('refuses %s server proof without RPC', async (_, serverProof) => {
    mocks.resolve.mockResolvedValueOnce(serverProof);
    expectStatus(await handler(request()), 409);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(
    Object.keys(references)
  )('rejects a confirmed proof for other %s', async (field) => {
    const different = { ...proof, intent: { ...intent, [field]: otherId } };
    const differentDigest = createJumiaBatchIntentDigest(different);
    mocks.resolve.mockResolvedValueOnce({
      ...different,
      digest: differentDigest,
    });
    expectStatus(
      await handler(request({ ...body, digest: differentDigest })),
      409
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['auth', { error: 'private detail' }, 401],
    ['csrf', { valid: false, response: 'private detail' }, 403],
    ['merchant', merchant(true, otherId), 404],
    ['merchant', merchant(false), 403],
    ['feature', { allowed: false, error: null }, 402],
    ['feature', { allowed: false, error: 'private detail' }, 500],
  ] as const)('fails closed for %s rejection (%s) before proof resolution', async (mock, value, status) => {
    mocks[mock].mockResolvedValueOnce(value);
    const response = await handler(request());
    expectStatus(response, status);
    expect(await response.text()).not.toContain('private detail');
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('passes the exact key contract on replay and returns the same batch', async () => {
    const accepted = await handler(request());
    expectStatus(accepted, 201);
    mocks.rpc.mockResolvedValueOnce({
      data: [{ ...row, replayed: true, status: 'cancelled' }],
      error: null,
    });
    const replay = await handler(request());
    expectStatus(replay, 200);
    expect(await replay.json()).toMatchObject({
      batchId,
      status: 'cancelled',
      replayed: true,
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc.mock.calls[0]).toEqual(mocks.rpc.mock.calls[1]);
  });

  it('rejects replay with an old confirmation after switching shops under the same client', async () => {
    expectStatus(await handler(request()), 201);
    const different = { ...proof, shopId: 'Shop-43' };
    mocks.resolve.mockResolvedValueOnce({
      ...different,
      digest: createJumiaBatchIntentDigest(different),
    });
    expectStatus(await handler(request()), 409);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('refuses changed source evidence even when request and proof digests agree', async () => {
    mocks.resolve.mockResolvedValueOnce({
      ...proof,
      intent: {
        ...intent,
        sourceVersions: [{ productId, sourceVersion: 'c'.repeat(64) }],
      },
    });
    expectStatus(await handler(request()), 409);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('reports lock contention as retryable without exposing database details', async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '55P03', message: 'private detail' },
    });
    const response = await handler(request());
    expectStatus(response, 409);
    expect(await response.json()).toEqual({
      error: 'Jumia selection source is busy; reload and retry',
    });
  });

  it.each([
    ['23505', 'Jumia idempotency key conflicts with an existing request', 409],
    ['23505', 'private detail', 500],
    ['25006', 'private detail', 500],
    ['22023', 'private detail', 409],
    ['55000', 'private detail', 409],
  ] as const)('sanitizes RPC error %s (%s)', async (code, message, status) => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { code, message, details: 'private detail' },
    });
    const response = await handler(request());
    expectStatus(response, status);
    expect(await response.text()).not.toContain('private detail');
  });

  it.each([
    ['ambiguous envelope', [row, row]],
    ['incorrect count', [{ ...row, total_items: 2 }]],
    ['wrong status for a fresh intent', [{ ...row, status: 'queued' }]],
    [
      'private response fields',
      [{ ...row, request_contract: 'private detail' }],
    ],
  ])('fails closed on an RPC response with %s', async (_, data) => {
    mocks.rpc.mockResolvedValueOnce({ data, error: null });
    const response = await handler(request());
    expectStatus(response, 500);
    expect(await response.text()).not.toContain('private detail');
  });
});
