import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
vi.mock('@/lib/get-merchant-for-api-request', async (original) => ({
  ...(await original<typeof import('@/lib/get-merchant-for-api-request')>()),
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
const digest = `jumia-batch-intent-v1:${'b'.repeat(64)}`;
const idempotencyKey = 'save-selection-1';
const references = { merchantId, selectionId, integrationId, sourceCategoryId };
const body = { ...references, digest, idempotencyKey };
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
const proof = {
  scope: 'exact-selection',
  expiresAt: '2099-01-01T00:00:00Z',
  selectionProductCount: 1,
  digest,
  intent,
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

async function createHandler(withResolver = true) {
  // Dynamic import preserves the existing route test while this feature is absent.
  const { createBatchIntentHandler } = await import('./create-intent');
  return createBatchIntentHandler(withResolver ? mocks.resolve : undefined);
}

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

  it('is not mounted as a production POST', () => {
    expect(route).not.toHaveProperty('POST');
  });

  it('even an accidentally constructed handler fails closed without a resolver', async () => {
    expectStatus(await (await createHandler(false))(request()), 503);
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('records only the exact trusted intent on the authenticated client', async () => {
    const response = await (await createHandler())(request());
    expectStatus(response, 201);
    expect(await response.json()).toEqual({
      batchId,
      status: 'preflight',
      totalItems: 1,
      replayed: false,
    });
    expect(mocks.merchant).toHaveBeenCalledExactlyOnceWith(client, userId, {
      requestedMerchantId: merchantId,
    });
    expect(mocks.feature).toHaveBeenCalledExactlyOnceWith(
      client,
      merchantId,
      'marketplace_sync'
    );
    expect(mocks.resolve).toHaveBeenCalledExactlyOnceWith(client, references);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'create_jumia_product_export_batch_intent',
      { p_intent: { ...intent, idempotencyKey } }
    );
  });

  it.each([
    ['mappings', { mappings: [{ productId }] }],
    ['trusted payload', { intent }],
    ['prepared payload', { payload: { productId } }],
    ['attempt', { attempt: {} }],
    ['feed', { feed: {} }],
    ['source versions', { sourceVersions: intent.sourceVersions }],
    ['page digest', { digest: `jumia-preflight-v1:${'b'.repeat(64)}` }],
    ['page scope', { sourcePage: { page: 1, limit: 1 } }],
    ['blank key', { idempotencyKey: '         ' }],
  ])('rejects caller-provided %s before business access', async (_, extra) => {
    expectStatus(
      await (await createHandler())(request({ ...body, ...extra })),
      400
    );
    expect(mocks.merchant).not.toHaveBeenCalled();
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('rejects invalid JSON before business access', async () => {
    const bad = new NextRequest(path, { method: 'POST', body: '{' });
    expectStatus(await (await createHandler())(bad), 400);
    expect(mocks.merchant).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('bounds request reading even without a Content-Length header', async () => {
    expectStatus(
      await (await createHandler())(
        request({ ...body, payload: 'x'.repeat(4096) })
      ),
      413
    );
    expect(mocks.merchant).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['expired', { ...proof, expiresAt: '2000-01-01T00:00:00Z' }],
    ['page-only', { ...proof, scope: 'page' }],
    [
      'forged digest',
      { ...proof, digest: `jumia-batch-intent-v1:${'c'.repeat(64)}` },
    ],
    [
      'wrong merchant',
      { ...proof, intent: { ...intent, merchantId: otherId } },
    ],
    [
      'wrong destination',
      { ...proof, intent: { ...intent, integrationId: otherId } },
    ],
    [
      'wrong selection',
      { ...proof, intent: { ...intent, selectionId: otherId } },
    ],
    [
      'wrong category',
      { ...proof, intent: { ...intent, sourceCategoryId: otherId } },
    ],
    ['partial selection', { ...proof, selectionProductCount: 2 }],
    [
      'unbound source',
      {
        ...proof,
        intent: {
          ...intent,
          sourceVersions: [{ productId: otherId, sourceVersion }],
        },
      },
    ],
    [
      'duplicate source rows',
      {
        ...proof,
        intent: {
          ...intent,
          sourceVersions: [...intent.sourceVersions, ...intent.sourceVersions],
        },
      },
    ],
    [
      'duplicate item rows',
      {
        ...proof,
        intent: { ...intent, items: [...intent.items, ...intent.items] },
      },
    ],
    [
      'duplicate seller SKUs on distinct variants',
      {
        ...proof,
        intent: {
          ...intent,
          items: [
            { ...intent.items[0], variantId: integrationId },
            { ...intent.items[0], variantId: otherId },
          ],
        },
      },
    ],
    [
      'unbound item',
      {
        ...proof,
        intent: {
          ...intent,
          items: [{ ...intent.items[0], productId: otherId }],
        },
      },
    ],
    ['embedded feed', { ...proof, intent: { ...intent, feed: {} } }],
    [
      'embedded mapping',
      {
        ...proof,
        intent: {
          ...intent,
          items: [
            { ...intent.items[0], mappingIntent: { categoryConfirmed: true } },
          ],
        },
      },
    ],
    ['missing', null],
  ])('refuses %s server proof without RPC', async (_, serverProof) => {
    mocks.resolve.mockResolvedValueOnce(serverProof);
    expectStatus(await (await createHandler())(request()), 409);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    [
      'unauthenticated session',
      401,
      () => mocks.auth.mockResolvedValueOnce({ error: 'private detail' }),
    ],
    [
      'invalid CSRF',
      403,
      () =>
        mocks.csrf.mockResolvedValueOnce({
          valid: false,
          response: new Response('private detail', { status: 403 }),
        }),
    ],
    [
      'wrong merchant',
      404,
      () => mocks.merchant.mockResolvedValueOnce(merchant(true, otherId)),
    ],
    [
      'missing manage permission',
      403,
      () => mocks.merchant.mockResolvedValueOnce(merchant(false)),
    ],
    [
      'missing marketplace entitlement',
      402,
      () =>
        mocks.feature.mockResolvedValueOnce({ allowed: false, error: null }),
    ],
    [
      'failed entitlement check',
      500,
      () =>
        mocks.feature.mockResolvedValueOnce({
          allowed: false,
          error: { message: 'private detail' },
        }),
    ],
  ])('denies %s before resolving proof', async (_, status, configure) => {
    configure();
    const response = await (await createHandler())(request());
    expectStatus(response, status);
    expect(await response.text()).not.toContain('private detail');
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('passes the exact key contract on replay and returns the same batch', async () => {
    const handler = await createHandler();
    const accepted = await handler(request());
    expectStatus(accepted, 201);
    mocks.rpc.mockResolvedValueOnce({
      data: [{ ...row, replayed: true, status: 'cancelled' }],
      error: null,
    });
    const replay = await handler(request());
    expectStatus(replay, 200);
    expect(await replay.json()).toEqual({
      batchId,
      status: 'cancelled',
      totalItems: 1,
      replayed: true,
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc.mock.calls[0]).toEqual(mocks.rpc.mock.calls[1]);
  });

  it('returns a sanitized conflict for a reused key with different trusted input', async () => {
    const newDigest = `jumia-batch-intent-v1:${'d'.repeat(64)}`;
    mocks.resolve.mockResolvedValueOnce({
      ...proof,
      digest: newDigest,
      intent: { ...intent, businessClientCode: 'updated-client-ng' },
    });
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '23505',
        message: 'Jumia idempotency key conflicts with an existing request',
        details: 'private detail',
      },
    });
    const response = await (await createHandler())(
      request({ ...body, digest: newDigest })
    );
    expectStatus(response, 409);
    expect(await response.text()).not.toContain('private detail');
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'create_jumia_product_export_batch_intent',
      {
        p_intent: {
          ...intent,
          businessClientCode: 'updated-client-ng',
          idempotencyKey,
        },
      }
    );
  });

  it('does not mistake an unrelated uniqueness failure for a key conflict', async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '23505', message: 'private detail' },
    });
    const response = await (await createHandler())(request());
    expectStatus(response, 500);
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
    const response = await (await createHandler())(request());
    expectStatus(response, 500);
    expect(await response.text()).not.toContain('private detail');
  });
});
