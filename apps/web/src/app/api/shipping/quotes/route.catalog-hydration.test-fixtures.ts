import type { NextRequest } from 'next/server';
import { vi } from 'vitest';

export const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
export const PRODUCT_ID = '550e8400-e29b-41d4-a716-446655440000';

export const giglQuote = {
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

export function buildSupabaseWithCatalog(products: Record<string, unknown>[]) {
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
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue({ data: products, error: null }),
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

export function buildQuoteHttpRequest(
  body: Record<string, unknown>
): NextRequest {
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
