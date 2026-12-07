vi.mock('@/lib/shipping/shipping-quote-route-proof', () => ({
  createShippingQuoteRouteProof: () => ({ signature: 'synthetic-test-proof' }),
}));

import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const giglQuote = {
  id: '22222222-2222-4222-8222-222222222222',
  provider: 'GIGL' as const,
  serviceTier: 'Standard',
  carrierName: 'GIG Logistics',
  displayName: 'GIG Logistics',
  estimatedDays: 3,
  price: 5000,
  currency: 'NGN',
  pickupIncluded: true,
  insuranceIncluded: true,
  expiresAt: new Date(Date.now() + 60_000),
};

const mockCreateAdminClient = vi.fn();
const mockCreateServerClient = vi.fn();
const mockGetMerchantForApiRequest = vi.fn();
const mockHasPermission = vi.fn();
const mockGetQuotes = vi.fn();

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_ID = '550e8400-e29b-41d4-a716-446655440000';

vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => mockCreateAdminClient(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: mockCreateAdminClient,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: mockCreateServerClient,
}));

vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: mockGetMerchantForApiRequest,
  toUserAccess: vi.fn((context: unknown) => context),
}));

vi.mock('@/lib/api-auth', () => ({
  hasPermission: mockHasPermission,
}));

vi.mock('@/lib/shipping', () => ({
  shippingService: {
    getQuotes: mockGetQuotes,
  },
}));

function buildSupabaseWithCatalog(products: Record<string, unknown>[]) {
  const persistedQuotes: unknown[] = [];
  const merchantSelect = {
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data: {
        business_name: 'Ogabassey',
        business_address: '12 Allen Avenue, Ikeja, Lagos',
        phone: '+2348012345678',
        country: 'NG',
        payout_currency: 'NGN',
        state_code: 'LA',
      },
      error: null,
    }),
  };

  const productsQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    ilike: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data: products, error: null }),
  };

  const from = vi.fn((table: string) => {
    if (table === 'merchants') {
      return { select: vi.fn(() => merchantSelect) };
    }
    if (table === 'products') {
      return productsQuery;
    }
    if (table === 'shipping_quotes') {
      return {
        upsert: vi.fn((payload: unknown) => {
          persistedQuotes.push(payload);
          return Promise.resolve({ error: null });
        }),
      };
    }
    throw new Error(`Unexpected table: ${table}`);
  });

  const client = {
    auth: {
      getUser: vi
        .fn()
        .mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null }),
    },
    from,
    rpc: vi.fn((name: string, args?: { p_quote?: unknown }) => {
      if (name === 'storefront_shipping_quote_storage_ready') {
        return Promise.resolve({ data: true, error: null });
      }
      if (name === 'persist_storefront_shipping_quote') {
        persistedQuotes.push(args?.p_quote);
        return Promise.resolve({ error: null });
      }
      if (name === 'get_storefront_shipping_rates') {
        return Promise.resolve({
          data: { locations: [], rates: [], zones: [] },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    }),
  };

  return { client, from, persistedQuotes, productsQuery };
}

function buildQuoteHttpRequest(body: Record<string, unknown>): NextRequest {
  return new Request('https://usebaci.com/api/shipping/quotes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      merchantId: MERCHANT_ID,
      shipmentType: 'domestic',
      receiver: {
        name: 'Ada Buyer',
        phone: '08011112222',
        address: '5 Balogun Street',
        city: 'Ikeja',
        state: 'Lagos',
        country: 'Nigeria',
        countryCode: 'NG',
      },
      ...body,
    }),
  }) as unknown as NextRequest;
}

describe('POST /api/shipping/quotes catalog hydration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHasPermission.mockReturnValue(true);
    mockGetMerchantForApiRequest.mockResolvedValue({
      merchantId: MERCHANT_ID,
      businessName: 'Ogabassey',
    });
    mockGetQuotes.mockResolvedValue({
      quotes: { featured: [giglQuote], all: [giglQuote] },
      sessionId: 'session-hydrated',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
  });

  it('hydrates client weight: 1 items by product_id before quoting and persisting', async () => {
    const { client, persistedQuotes } = buildSupabaseWithCatalog([
      {
        id: PRODUCT_ID,
        name: 'iPhone 15 Pro',
        weight_value: 2500,
        weight_unit: 'g',
        dimensions: { length: 10, width: 5, height: 2, unit: 'in' },
        commodity_code: '851713',
      },
    ]);
    mockCreateAdminClient.mockReturnValue(client);
    mockCreateServerClient.mockResolvedValue(client);

    const { POST } = await import('./route');
    const response = await POST(
      buildQuoteHttpRequest({
        items: [
          {
            product_id: PRODUCT_ID,
            name: 'iPhone 15 Pro',
            quantity: 1,
            weight: 1,
            value: 450_000,
          },
        ],
      })
    );

    expect(response.status).toBe(200);
    expect(mockGetQuotes).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            product_id: PRODUCT_ID,
            name: 'iPhone 15 Pro',
            weight: 2.5,
            value: 450_000,
            length: 25.4,
            width: 12.7,
            height: 5.08,
            hsCode: '851713',
          }),
        ],
      }),
      expect.any(Array)
    );
    expect(persistedQuotes[0]).toMatchObject({
      quote_request: expect.objectContaining({
        items: [
          expect.objectContaining({
            weight: 2.5,
            hsCode: '851713',
            length: 25.4,
            width: 12.7,
            height: 5.08,
          }),
        ],
      }),
    });
  });

  it('hydrates legacy name-only payloads without product_id before quoting', async () => {
    const { client } = buildSupabaseWithCatalog([
      {
        id: PRODUCT_ID,
        name: 'Samsung Galaxy S24',
        weight_value: 1.8,
        weight_unit: 'kg',
        dimensions: { length: 20, width: 12, height: 6, unit: 'cm' },
        commodity_code: '851712',
      },
    ]);
    mockCreateAdminClient.mockReturnValue(client);
    mockCreateServerClient.mockResolvedValue(client);

    const { POST } = await import('./route');
    const response = await POST(
      buildQuoteHttpRequest({
        items: [
          {
            name: 'Samsung Galaxy S24',
            quantity: 2,
            weight: 1,
            value: 700_000,
          },
        ],
      })
    );

    expect(response.status).toBe(200);
    expect(mockGetQuotes).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            name: 'Samsung Galaxy S24',
            quantity: 2,
            weight: 1.8,
            value: 700_000,
            length: 20,
            width: 12,
            height: 6,
            hsCode: '851712',
          }),
        ],
      }),
      expect.any(Array)
    );
  });

  it('preserves merchant_rates_only fast path without querying products', async () => {
    const { client, from } = buildSupabaseWithCatalog([]);
    mockCreateAdminClient.mockReturnValue(client);
    mockCreateServerClient.mockResolvedValue(client);

    const { POST } = await import('./route');
    const response = await POST(
      buildQuoteHttpRequest({
        merchant_rates_only: true,
        supports_merchant_rates: true,
        items: [
          {
            product_id: PRODUCT_ID,
            name: 'Phone',
            quantity: 1,
            weight: 1,
            value: 100_000,
          },
        ],
      })
    );

    expect(response.status).toBe(200);
    expect(from).not.toHaveBeenCalledWith('products');
    expect(mockGetQuotes).not.toHaveBeenCalled();
  });
});
