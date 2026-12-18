vi.mock('@/lib/shipping/shipping-quote-route-proof', () => ({
  createShippingQuoteRouteProof: () => ({ signature: 'synthetic-test-proof' }),
}));

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildQuoteHttpRequest,
  buildSupabaseWithCatalog,
  giglQuote,
  MERCHANT_ID,
  PRODUCT_ID,
} from './route.catalog-hydration.test-fixtures';

const mockCreateAdminClient = vi.fn();
const mockCreateServerClient = vi.fn();
const mockGetMerchantForApiRequest = vi.fn();
const mockHasPermission = vi.fn();
const mockGetQuotes = vi.fn();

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
