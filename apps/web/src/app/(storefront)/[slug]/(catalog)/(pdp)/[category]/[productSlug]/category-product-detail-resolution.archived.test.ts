import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import { resolveCategoryProductForMerchant } from './category-product-detail-resolution';

const cachedDataMocks = vi.hoisted(() => ({
  getCachedLegacyProductRedirectTarget: vi.fn(),
  getCachedProductWithDetails: vi.fn(),
}));

vi.mock('@/lib/cached-data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/cached-data')>()),
  getCachedLegacyProductRedirectTarget:
    cachedDataMocks.getCachedLegacyProductRedirectTarget,
  getCachedProductWithDetails: cachedDataMocks.getCachedProductWithDetails,
}));

const merchant = {
  id: 'merchant-1',
  slug: 'store',
} as CachedMerchant;

describe('resolveCategoryProductForMerchant — archived variant sanitization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('clears serialized effective_policy, available_units, and is_purchasable on archived PDP variants', async () => {
    cachedDataMocks.getCachedProductWithDetails.mockResolvedValue({
      id: 'product-1',
      merchant_id: 'merchant-1',
      name: 'Phone X',
      slug: 'phone-x',
      status: 'archived',
      description: 'Discontinued flagship',
      price: '1200000',
      condition: 'new',
      manage_stock: false,
      stock: 5,
      stock_quantity: 5,
      category: 'Phones',
      categories: {
        id: 'category-1',
        name: 'Smartphones',
        slug: 'smartphones',
      },
      images: ['https://cdn.example/primary.avif'],
      product_variants: [
        {
          id: 'variant-archived-unlimited',
          product_id: 'product-1',
          stock_quantity: 4,
          effective_policy: 'serialized_then_unlimited',
          available_units: 3,
          attributes: { storage: '256GB' },
        },
      ],
      product_offers: [],
    });

    const result = await resolveCategoryProductForMerchant(
      merchant,
      'smartphones',
      'phone-x'
    );

    expect(result).toMatchObject({
      product: {
        manage_stock: true,
        stock: 0,
        variants: [
          {
            stock_quantity: 0,
            inventory_tracking_policy: 'off',
            effective_policy: 'off',
            available_units: 0,
            is_purchasable: false,
          },
        ],
      },
    });
  });
});
