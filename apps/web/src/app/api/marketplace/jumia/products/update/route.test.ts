import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const { createClient, from, getUser, rpc, forIntegration } = vi.hoisted(() => ({
  createClient: vi.fn(),
  from: vi.fn(() => {
    throw new Error('Retired route must not access tables');
  }),
  getUser: vi.fn(),
  rpc: vi.fn(() => {
    throw new Error('Retired route must not call database RPCs');
  }),
  forIntegration: vi.fn(() => {
    throw new Error('Retired route must not acquire Jumia credentials');
  }),
}));

vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient }));
vi.mock('@/lib/jumia/client', () => ({ JumiaClient: { forIntegration } }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

const fetchMock = vi.fn(() => {
  throw new Error('Retired route must not call the provider');
});
const CSRF_TOKEN = 'synthetic-csrf-token';

function makeRequest(body: string, csrfHeader = CSRF_TOKEN) {
  return new NextRequest(
    'http://localhost/api/marketplace/jumia/products/update',
    {
      method: 'POST',
      body,
      headers: {
        'Content-Type': 'application/json',
        Cookie: `csrf-token=${CSRF_TOKEN}`,
        'x-csrf-token': csrfHeader,
      },
    }
  );
}

function legacyBody(overrides: Record<string, unknown>) {
  return JSON.stringify({
    integrationId: '00000000-0000-4000-8000-000000000099',
    productId: '00000000-0000-4000-8000-000000000002',
    overrides,
  });
}

describe('POST /api/marketplace/jumia/products/update', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createClient.mockReturnValue({ auth: { getUser }, from, rpc });
    getUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['base price', { jumia_price: 1500 }],
    [
      'sale price',
      {
        jumia_sale_price: 900,
        jumia_sale_start: '2027-01-01',
        jumia_sale_end: '2027-01-07',
      },
    ],
    ['per-SKU price record', { jumia_prices: { 'SKU-1': 1500 } }],
    ['listing status', { is_active: false }],
    ['sync controls', { sync_inventory: true, sync_price: true }],
  ])('returns a non-cacheable 410 for legacy %s without making changes', async (_, overrides) => {
    const request = makeRequest(legacyBody(overrides));

    const response = await POST(request);

    expect(response.status).toBe(410);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({
      code: 'jumia_product_update_retired',
      error: 'Legacy Jumia product updates are no longer supported.',
    });
    expect(request.bodyUsed).toBe(false);
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(forIntegration).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not parse malformed JSON before refusing an authenticated request', async () => {
    const request = makeRequest('{invalid');

    const response = await POST(request);

    expect(response.status).toBe(410);
    expect(request.bodyUsed).toBe(false);
  });

  it('preserves real CSRF validation before attempting authentication', async () => {
    const request = makeRequest(legacyBody({ is_active: false }), 'mismatch');

    const response = await POST(request);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: 'Invalid CSRF token',
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(request.bodyUsed).toBe(false);
  });

  it('returns 401 for a valid CSRF token without an authenticated session', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    const request = makeRequest(legacyBody({ is_active: false }));

    const response = await POST(request);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
    expect(request.bodyUsed).toBe(false);
  });

  it('does not expose an unexpected auth error', async () => {
    getUser.mockRejectedValue(new Error('private diagnostic'));

    const response = await POST(makeRequest(legacyBody({ is_active: false })));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Unable to verify request',
    });
  });
});
