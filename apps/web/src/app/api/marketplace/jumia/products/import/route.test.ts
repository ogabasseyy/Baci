import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  authenticateApiRequest: vi.fn(),
  getUserAccess: vi.fn(),
  hasPermission: vi.fn(),
  requireMerchantFeatureAccess: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  forIntegration: vi.fn(),
  bindRetainedJumiaWebClient: vi.fn(),
  getAllProducts: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: mocks.authenticateApiRequest,
  getUserAccess: mocks.getUserAccess,
  hasPermission: mocks.hasPermission,
}));
vi.mock('@/lib/merchant-feature-gates', () => ({
  requireMerchantFeatureAccess: mocks.requireMerchantFeatureAccess,
}));
vi.mock('@/lib/jumia/client', () => ({
  JumiaClient: { forIntegration: mocks.forIntegration },
}));
vi.mock('@/lib/jumia/bind-retained-jumia-web-client', () => ({
  bindRetainedJumiaWebClient: mocks.bindRetainedJumiaWebClient,
}));
vi.mock('@/lib/jumia/catalog', () => ({
  getAllProducts: mocks.getAllProducts,
}));

const merchantId = '00000000-0000-4000-8000-000000000001';
const integrationId = '00000000-0000-4000-8000-000000000099';
const validBody = JSON.stringify({ integrationId, merchantId });

function makeRequest(body: string, csrfToken = 'test-csrf-token') {
  return new NextRequest(
    'http://localhost/api/marketplace/jumia/products/import',
    {
      method: 'POST',
      body,
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'csrf-token=test-csrf-token',
        'x-csrf-token': csrfToken,
      },
    }
  );
}

describe('retired Jumia product import POST', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.authenticateApiRequest.mockResolvedValue({
      user: { id: 'test-user' },
      error: null,
      supabase: { from: mocks.from, rpc: mocks.rpc },
    });
    mocks.getUserAccess.mockResolvedValue({ merchantId });
    mocks.hasPermission.mockReturnValue(true);
    mocks.requireMerchantFeatureAccess.mockResolvedValue(null);
    mocks.forIntegration.mockRejectedValue({ status: 404 });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('Unexpected fetch'))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['formerly valid direct payload', validBody],
    ['former dashboard merchant-only payload', JSON.stringify({ merchantId })],
    ['invalid JSON payload', '{"integrationId":'],
  ])('returns a no-store retirement response: %s', async (_label, body) => {
    const req = makeRequest(body);

    const res = await POST(req);

    expect(res.status).toBe(410);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({
      error: 'Jumia product import has been retired.',
      code: 'JUMIA_PRODUCT_IMPORT_RETIRED',
    });
    expect(req.bodyUsed).toBe(false);
    expect(mocks.authenticateApiRequest).toHaveBeenCalledExactlyOnceWith(req);
    expect(mocks.getUserAccess).not.toHaveBeenCalled();
    expect(mocks.hasPermission).not.toHaveBeenCalled();
    expect(mocks.requireMerchantFeatureAccess).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.forIntegration).not.toHaveBeenCalled();
    expect(mocks.bindRetainedJumiaWebClient).not.toHaveBeenCalled();
    expect(mocks.getAllProducts).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('denies an invalid CSRF token for an authenticated caller', async () => {
    const res = await POST(makeRequest(validBody, 'wrong-token'));

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'Invalid CSRF token' });
    expect(mocks.authenticateApiRequest).toHaveBeenCalledOnce();
  });

  it('denies an unauthenticated request before CSRF validation', async () => {
    mocks.authenticateApiRequest.mockResolvedValue({
      user: null,
      error: 'Not authenticated',
      supabase: null,
    });

    const res = await POST(makeRequest(validBody, 'wrong-token'));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
  });
});
