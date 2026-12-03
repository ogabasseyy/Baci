import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';

const mocks = vi.hoisted(() => ({
  searchProducts: vi.fn(),
  readPdpSnapshot: vi.fn(),
  loadMerchantRates: vi.fn(),
  researchSpecs: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/ai/chat-catalog-handlers', () => ({
  handleSearchProducts: mocks.searchProducts,
}));
vi.mock('@/lib/storefront-pdp-core-snapshot', () => ({
  readStorefrontPdpCoreSnapshot: mocks.readPdpSnapshot,
}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({}),
}));
vi.mock('@/app/api/shipping/quotes/load-public-merchant-rates', () => ({
  loadPublicMerchantRates: mocks.loadMerchantRates,
}));
vi.mock('@/ai/ekaette-product-research', () => ({
  researchEkaetteProductSpecs: mocks.researchSpecs,
}));

import { createEkaetteChatwootTools } from './ekaette-chatwoot-tools';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_1 = '33333333-3333-4333-8333-333333333333';
const VARIANT_2 = '44444444-4444-4444-8444-444444444444';

const iphone13: ChatProductResult = {
  id: PRODUCT_ID,
  name: 'iPhone 13',
  slug: 'iphone-13',
  brand: 'Apple',
  category: 'Smartphones',
  description: 'Apple smartphone',
  price: 385000,
  stock: 4,
  status: 'active',
  image_url: 'https://cdn.example.test/iphone-13.avif',
  has_variants: true,
  has_condition_offers: false,
};

const galaxyS24: ChatProductResult = {
  id: '55555555-5555-4555-8555-555555555555',
  name: 'Samsung Galaxy S24',
  slug: 'samsung-galaxy-s24',
  brand: 'Samsung',
  category: 'Smartphones',
  description: 'Samsung flagship',
  price: 690000,
  stock: 3,
  status: 'active',
  image_url: 'https://cdn.example.test/s24.avif',
  has_variants: false,
  has_condition_offers: false,
};

const execCtx = { toolCallId: 'tc-1', messages: [] };
const makeTools = (
  initialProducts: readonly ChatProductResult[] = [iphone13],
  shoppingEnabled = true
) =>
  createEkaetteChatwootTools({
    merchantId: MERCHANT_ID,
    currency: 'NGN',
    modelId: 'gpt-6-luna',
    shoppingEnabled,
    initialProducts,
  });

describe('createEkaetteChatwootTools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('searches the live catalog and records discovered products in the collector', async () => {
    mocks.searchProducts.mockResolvedValueOnce({
      products: [galaxyS24],
      total: 1,
    });

    const { tools, collector } = makeTools([iphone13]);

    const result = await tools.searchCatalog.execute?.(
      { query: 'Galaxy S24', maxPrice: 800000 },
      execCtx
    );

    expect(mocks.searchProducts).toHaveBeenCalledWith({
      query: 'Galaxy S24',
      maxPrice: 800000,
    });
    expect(result).toMatchObject({
      total: 1,
      currency: 'NGN',
      products: [
        expect.objectContaining({
          name: 'Samsung Galaxy S24',
          slug: 'samsung-galaxy-s24',
          price: 690000,
          stockStatus: 'in_stock',
        }),
      ],
    });
    expect(collector.discoveredProducts.has('iphone-13')).toBe(true);
    expect(collector.discoveredProducts.has('samsung-galaxy-s24')).toBe(true);
  });

  it('loads live variant prices/stock and caches the projected card in the collector', async () => {
    mocks.readPdpSnapshot.mockResolvedValueOnce({
      status: 'found',
      value: {
        kind: 'product',
        product: {
          id: PRODUCT_ID,
          merchant_id: MERCHANT_ID,
          slug: 'iphone-13',
          name: 'iPhone 13',
          price: 385000,
          status: 'active',
          has_variants: true,
          has_condition_offers: false,
          manage_stock: true,
          images: ['https://cdn.example.test/iphone-13.avif'],
          product_variants: [
            {
              id: VARIANT_1,
              product_id: PRODUCT_ID,
              attributes: { storage: '128GB', color: 'Blue' },
              condition: 'used',
              price_override: 385000,
              stock_quantity: 2,
              in_stock: true,
            },
            {
              id: VARIANT_2,
              product_id: PRODUCT_ID,
              attributes: { storage: '256GB', color: 'Midnight' },
              condition: 'new',
              price_override: 520000,
              stock_quantity: 0,
              in_stock: false,
            },
          ],
        },
      },
    });

    const { tools, collector } = createEkaetteChatwootTools({
      merchantId: MERCHANT_ID,
      currency: 'NGN',
      modelId: 'gpt-6-luna',
      shoppingEnabled: true,
      initialProducts: [iphone13],
    });

    const result = await tools.getProductVariantsAndStock.execute?.(
      { slug: 'iphone-13' },
      execCtx
    );

    expect(result).toMatchObject({
      found: true,
      slug: 'iphone-13',
      availability: 'in_stock',
      priceRange: { min: 385000, max: 385000 },
      conditions: ['used', 'new'],
      inStockVariantCount: 1,
      outOfStockVariantCount: 1,
      inStockVariants: [
        {
          attributes: { storage: '128GB', color: 'Blue' },
          condition: 'used',
          price: 385000,
        },
      ],
    });
    expect(collector.inspectedProducts.get('iphone-13')?.variants).toHaveLength(
      2
    );

    // Second call hits in-memory collector cache without another DB read
    await tools.getProductVariantsAndStock.execute?.(
      { slug: 'iphone-13' },
      execCtx
    );
    expect(mocks.readPdpSnapshot).toHaveBeenCalledTimes(1);
  });

  it('returns live state-level NGN delivery options and captures deliveryQuote', async () => {
    mocks.loadMerchantRates.mockResolvedValueOnce({
      quotes: [
        {
          id: 'q-1',
          provider: 'MERCHANT',
          serviceTier: 'Express',
          carrierName: 'GIG Logistics',
          displayName: 'Lagos Same-Day Delivery',
          estimatedDays: 1,
          deliveryRange: 'Same day',
          price: 4500,
          currency: 'NGN',
          pickupIncluded: false,
          insuranceIncluded: false,
          expiresAt: new Date(),
        },
      ],
    });

    const { tools, collector } = makeTools([]);

    const result = await tools.getDeliveryEstimate.execute?.(
      { state: 'Lagos', subtotal: 385000 },
      execCtx
    );

    expect(result).toMatchObject({
      available: true,
      state: 'Lagos',
      currency: 'NGN',
      options: [
        {
          displayName: 'Lagos Same-Day Delivery',
          price: 4500,
          currency: 'NGN',
          deliveryRange: 'Same day',
        },
      ],
    });
    expect(collector.deliveryQuote).toMatchObject({
      state: 'Lagos',
      currency: 'NGN',
      options: [{ displayName: 'Lagos Same-Day Delivery', price: 4500 }],
    });

    mocks.loadMerchantRates.mockResolvedValueOnce({
      quotes: [],
      loadFailed: true,
    });
    const failed = await tools.getDeliveryEstimate.execute?.(
      { state: 'Rivers', subtotal: 385000 },
      execCtx
    );
    expect(failed).toMatchObject({
      available: false,
      state: 'Rivers',
      reason: 'rate_lookup_unavailable',
    });
    expect(collector.deliveryQuote).toBeUndefined();
  });

  it('runs multi-product official manufacturer spec lookups for comparisons', async () => {
    mocks.researchSpecs
      .mockResolvedValueOnce({
        productName: 'iPhone 13',
        productSlug: 'iphone-13',
        topic: 'camera specifications',
        summary: 'iPhone 13 has a dual 12MP camera system.',
        source: 'https://support.apple.com/en-us/111872',
      })
      .mockResolvedValueOnce({
        productName: 'Samsung Galaxy S24',
        productSlug: 'samsung-galaxy-s24',
        topic: 'camera specifications',
        summary: 'Galaxy S24 features a 50MP triple rear camera array.',
        source: 'https://www.samsung.com/us/smartphones/galaxy-s24/specs/',
      });

    const { tools, collector } = makeTools([iphone13, galaxyS24]);

    const result = await tools.lookupManufacturerSpecs?.execute?.(
      {
        productSlugs: ['iphone-13', 'samsung-galaxy-s24', 'unknown-slug'],
        topic: 'camera specifications',
      },
      execCtx
    );

    expect(mocks.researchSpecs).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      specs: [
        expect.objectContaining({ productSlug: 'iphone-13' }),
        expect.objectContaining({ productSlug: 'samsung-galaxy-s24' }),
      ],
    });
    expect(collector.specHighlights).toHaveLength(2);
  });

  it('omits lookupManufacturerSpecs when shoppingEnabled is false', () => {
    const { tools } = makeTools([iphone13], false);

    expect(tools.lookupManufacturerSpecs).toBeUndefined();
    expect(tools.searchCatalog).toBeDefined();
    expect(tools.getProductVariantsAndStock).toBeDefined();
    expect(tools.getDeliveryEstimate).toBeDefined();
  });
});
