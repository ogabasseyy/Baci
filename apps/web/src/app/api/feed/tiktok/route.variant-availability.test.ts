import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockResolveFeedMerchant = vi.fn();
const mockGetCachedGoogleMerchantFeedData = vi.fn();

vi.mock('@/lib/feed-identifier', () => ({
  MerchantNotFoundError: class extends Error {},
  resolveFeedMerchant: (...args: unknown[]) => mockResolveFeedMerchant(...args),
}));

vi.mock('@/app/api/feed/google-merchant/feed-data', () => ({
  getCachedGoogleMerchantFeedData: (...args: unknown[]) =>
    mockGetCachedGoogleMerchantFeedData(...args),
}));

vi.mock('@/app/api/feed/google-merchant/hydrate-google-feed-inventory', () => ({
  hydrateGoogleMerchantFeedProducts: async (_id: string, products: unknown) =>
    products,
}));

describe('GET /api/feed/tiktok — variant availability SSoT', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveFeedMerchant.mockResolvedValue({
      id: 'merchant-1',
      business_name: 'Ogabassey',
      country: 'NG',
      payout_currency: 'NGN',
      slug: 'ogabassey',
    });
  });

  it('marks a parent TikTok listing in_stock when at least one selectable variant is purchasable under serialized_then_unlimited', async () => {
    mockGetCachedGoogleMerchantFeedData.mockResolvedValue({
      custom_domain: 'ogabassey.com',
      slug: 'ogabassey',
      products: [
        {
          id: 'prod-var-1',
          name: 'iPhone 16 Pro',
          description: 'Titanium smartphone',
          slug: 'iphone-16-pro',
          price: 1_550_000,
          condition: 'new',
          manage_stock: false,
          inventory_tracking_policy: 'serialized_strict',
          stock: 0,
          stock_quantity: 0,
          has_variants: true,
          variants: [
            {
              id: 'var-strict-0',
              stock_quantity: 0,
              effective_policy: 'serialized_strict',
              available_units: 0,
            },
            {
              id: 'var-unlimited',
              stock_quantity: 0,
              effective_policy: 'serialized_then_unlimited',
              available_units: 0,
            },
          ],
        },
      ],
      imageManifest: {
        'prod-var-1': [
          {
            verified_url: 'https://cdn.ogabassey.com/products/iphone16pro.jpg',
            verified_format: 'jpeg',
            status: 'verified',
            is_primary: true,
            position: 0,
          },
        ],
      },
    });

    const { GET } = await import('./route');
    const response = await GET(
      new NextRequest(
        'https://ogabassey.com/api/feed/tiktok?merchant_slug=ogabassey'
      )
    );
    const xml = await response.text();

    expect(response.status).toBe(200);
    expect(xml).toContain('<availability>in_stock</availability>');
  });
});
