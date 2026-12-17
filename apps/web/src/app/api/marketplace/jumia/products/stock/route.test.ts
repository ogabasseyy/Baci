import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getUser: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  getMerchant: vi.fn(),
  loadMappings: vi.fn(),
  forIntegration: vi.fn(),
  bindTransport: vi.fn(),
  updateStock: vi.fn(),
  reconcile: vi.fn(),
  trackStock: vi.fn(),
  fetch: vi.fn(() => {
    throw new Error('Network is not allowed in stock retirement tests');
  }),
}));

vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: mocks.getMerchant,
  toUserAccess: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({ hasPermission: () => true }));
vi.mock('@/lib/merchant-feature-gates', () => ({
  requireMerchantFeatureAccess: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/jumia/client', () => ({
  JumiaClient: { forIntegration: mocks.forIntegration },
  JumiaApiError: class extends Error {},
  jumiaErrorResponse: vi.fn(),
}));
vi.mock('@/lib/jumia/bind-retained-jumia-web-client', () => ({
  bindRetainedJumiaWebClient: mocks.bindTransport,
}));
vi.mock('@/lib/jumia/load-jumia-stock-mappings', () => ({
  loadJumiaStockMappings: mocks.loadMappings,
  getPushReadyJumiaStockMappings: vi.fn(),
}));
vi.mock('@/lib/jumia/feeds', () => ({ updateStock: mocks.updateStock }));
vi.mock('@/lib/jumia/reconcile-jumia-stock-feeds', () => ({
  reconcileJumiaStockFeeds: mocks.reconcile,
}));
vi.mock('@/lib/jumia/update-jumia-stock-tracking', () => ({
  updateJumiaStockTracking: mocks.trackStock,
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

const CSRF = 'synthetic-stock-csrf-token';
const LEGACY_QUERY = '?integrationId=00000000-0000-4000-8000-000000000099';

function makeRequest(query = LEGACY_QUERY, body?: string, csrfHeader = CSRF) {
  return new NextRequest(
    `http://localhost/api/marketplace/jumia/products/stock${query}`,
    {
      method: 'POST',
      body,
      headers: {
        'Content-Type': 'application/json',
        Cookie: `csrf-token=${CSRF}`,
        'x-csrf-token': csrfHeader,
      },
    }
  );
}

describe('POST /api/marketplace/jumia/products/stock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createClient.mockReturnValue({
      auth: { getUser: mocks.getUser },
      from: mocks.from,
      rpc: mocks.rpc,
    });
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'synthetic-user' } },
      error: null,
    });
    mocks.getMerchant.mockResolvedValue({ merchantId: 'synthetic-merchant' });
    mocks.forIntegration.mockResolvedValue({ shopId: 'synthetic-shop' });
    mocks.loadMappings.mockResolvedValue({ mappings: [], error: null });
    vi.stubGlobal('fetch', mocks.fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['the legacy integration-wide request', LEGACY_QUERY, undefined],
    [
      'a caller-supplied stock payload',
      LEGACY_QUERY,
      '{"stockUpdates":[{"sellerSku":"SYNTHETIC-SKU","stock":2}]}',
    ],
    ['a malformed request', '?integrationId=not-a-uuid', '{invalid'],
    ['an unscoped request', '', undefined],
  ])('returns a non-cacheable 410 for %s without accessing stock authority', async (_, query, body) => {
    const request = makeRequest(query, body);
    const response = await POST(request);

    expect(response.status).toBe(410);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({
      code: 'jumia_stock_sync_retired',
      error: 'Integration-wide Jumia stock sync is no longer supported.',
    });
    expect(request.bodyUsed).toBe(false);
    expect(mocks.getMerchant).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.forIntegration).not.toHaveBeenCalled();
    expect(mocks.loadMappings).not.toHaveBeenCalled();
    expect(mocks.bindTransport).not.toHaveBeenCalled();
    expect(mocks.reconcile).not.toHaveBeenCalled();
    expect(mocks.updateStock).not.toHaveBeenCalled();
    expect(mocks.trackStock).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('checks the real CSRF token before authentication', async () => {
    const request = makeRequest(LEGACY_QUERY, '{invalid', 'mismatch');
    const response = await POST(request);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: 'Invalid CSRF token',
    });
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(request.bodyUsed).toBe(false);
  });

  it('returns 401 without a session even with a valid CSRF token', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const request = makeRequest(LEGACY_QUERY, '{invalid');
    const response = await POST(request);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
    expect(mocks.getMerchant).not.toHaveBeenCalled();
    expect(request.bodyUsed).toBe(false);
  });

  it('does not disclose unexpected errors while checking authentication', async () => {
    mocks.getUser.mockRejectedValue(new Error('synthetic internal diagnostic'));
    const response = await POST(makeRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Unable to verify request',
    });
  });
});
