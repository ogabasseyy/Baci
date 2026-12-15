import { beforeEach, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { generateGoogleMerchantFeedForIdentifier } from './feed-service';

const { resolveMerchant, feedData, warn } = vi.hoisted(() => ({
  resolveMerchant: vi.fn(),
  feedData: vi.fn(),
  warn: vi.fn(),
}));
vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock('@/lib/feed-identifier', () => ({
  resolveFeedMerchant: resolveMerchant,
  MerchantNotFoundError: class extends Error {},
}));
vi.mock('./feed-data', () => ({ getCachedGoogleMerchantFeedData: feedData }));
vi.mock('./hydrate-google-feed-inventory', () => ({
  hydrateGoogleMerchantFeedProducts: async (
    _merchantId: string,
    products: unknown
  ) => products,
}));
vi.mock('@/lib/logger', () => ({ logger: { warn, error: vi.fn() } }));

beforeEach(() => {
  vi.clearAllMocks();
  feedData.mockResolvedValue({
    custom_domain: 'ogabassey.com',
    slug: 'ogabassey',
    products: [
      {
        id: 'p',
        name: 'Phone',
        slug: 'phone',
        description: 'Phone',
        variant_model: 'sku_matrix',
        price: 500,
        variants: [
          { id: 'first', condition: 'new' },
          { id: 'second', price_override: 400, condition: 'used' },
          { id: 'no-condition', price_override: 400, condition: null },
          { id: 'unknown', price_override: 400, condition: 'other' },
          { id: 'unpriced', condition: 'new', price_override: 0 },
        ],
      },
    ],
    imageManifest: {
      p: [
        {
          variant_id: 'first',
          verified_url: 'https://cdn.example.com/first.jpg',
          verified_format: 'jpeg',
          status: 'verified',
          is_primary: true,
          position: 0,
        },
      ],
    },
  });
});
async function build(id: string, enabled: boolean) {
  resolveMerchant.mockResolvedValueOnce({
    id,
    slug: 'ogabassey',
    business_name: 'Ogabassey',
    gmc_variants_enabled: enabled,
  });
  const result = await generateGoogleMerchantFeedForIdentifier({
    identifier: 'ogabassey',
    isBySlug: true,
  });
  expect(result).toMatchObject({
    success: true,
    xml: expect.stringContaining('variantId=first'),
  });
}
it('reports only eligible variants missing verified images in a partially listed family', async () => {
  await build(OGABASSEY_MERCHANT_ID, true);
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ missingCount: 1, variantIds: ['second'] })
  );
});
it('does not flag legitimate family-only listings', async () => {
  await build(OGABASSEY_MERCHANT_ID, false);
  expect(warn).not.toHaveBeenCalled();
});
it('does not report another merchant’s variants', async () => {
  await build('another-merchant', true);
  expect(warn).not.toHaveBeenCalled();
});
