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
const execCtx = { toolCallId: 'tc-guard', messages: [] };

const makeProduct = (slug: string, name: string): ChatProductResult => ({
  id: slug,
  name,
  slug,
  brand: 'Apple',
  category: 'Smartphones',
  description: name,
  price: 500000,
  stock: 2,
  status: 'active',
  image_url: null,
  has_variants: false,
  has_condition_offers: false,
});

describe('createEkaetteChatwootTools safety guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fails closed in searchCatalog when merchant currency is unavailable', async () => {
    const { tools, collector } = createEkaetteChatwootTools({
      merchantId: MERCHANT_ID,
      currency: '',
      modelId: 'gpt-6-luna',
      shoppingEnabled: true,
      initialProducts: [],
    });

    const result = await tools.searchCatalog.execute?.(
      { query: 'iPhone 15' },
      execCtx
    );

    expect(mocks.searchProducts).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      error: expect.stringContaining('currency'),
      products: [],
    });
    expect(collector.discoveredProducts.size).toBe(0);
  });

  it('derives delivery timelineNote from returned shipping options instead of hardcoding GIG/same-day', async () => {
    mocks.loadMerchantRates.mockResolvedValueOnce({
      quotes: [
        {
          id: 'q-1',
          provider: 'MERCHANT',
          serviceTier: 'Standard',
          carrierName: 'Merchant Courier',
          displayName: 'Lagos Standard Delivery',
          estimatedDays: 3,
          deliveryRange: '2-3 business days',
          price: 3500,
          currency: 'NGN',
          pickupIncluded: false,
          insuranceIncluded: false,
          expiresAt: new Date(),
        },
      ],
    });

    const { tools, collector } = createEkaetteChatwootTools({
      merchantId: MERCHANT_ID,
      currency: 'NGN',
      modelId: 'gpt-6-luna',
      shoppingEnabled: true,
      initialProducts: [],
    });

    const result = await tools.getDeliveryEstimate.execute?.(
      { state: 'Lagos' },
      execCtx
    );

    expect(result).toMatchObject({
      available: true,
      timelineNote:
        'Estimated delivery to Lagos: 2-3 business days. Exact timeline confirmed at checkout.',
    });
    expect(collector.deliveryQuote?.timelineNote).not.toMatch(/same-day|GIG/i);
  });

  it('leaves delivery timeline unconfirmed when options have no configured deliveryRange', async () => {
    mocks.loadMerchantRates.mockResolvedValueOnce({
      quotes: [
        {
          id: 'q-2',
          provider: 'MERCHANT',
          serviceTier: 'Standard',
          carrierName: 'Store Delivery',
          displayName: 'Flat Rate',
          price: 2500,
          currency: 'NGN',
          pickupIncluded: false,
          insuranceIncluded: false,
          expiresAt: new Date(),
        },
      ],
    });

    const { tools } = createEkaetteChatwootTools({
      merchantId: MERCHANT_ID,
      currency: 'NGN',
      modelId: 'gpt-6-luna',
      shoppingEnabled: true,
      initialProducts: [],
    });

    const result = await tools.getDeliveryEstimate.execute?.(
      { state: 'Lagos' },
      execCtx
    );

    expect(result).toMatchObject({
      available: true,
      timelineNote: 'Delivery timeline will be confirmed at checkout.',
    });
  });

  it('caps accumulated specHighlights at 3 across multiple lookupManufacturerSpecs calls', async () => {
    mocks.researchSpecs
      .mockResolvedValueOnce({
        productName: 'iPhone 13',
        productSlug: 'iphone-13',
        topic: 'camera specifications',
        summary: 'Dual 12MP.',
        source: 'https://support.apple.com/iphone-13',
      })
      .mockResolvedValueOnce({
        productName: 'iPhone 14',
        productSlug: 'iphone-14',
        topic: 'camera specifications',
        summary: 'Dual 12MP Photonic Engine.',
        source: 'https://support.apple.com/iphone-14',
      })
      .mockResolvedValueOnce({
        productName: 'iPhone 13',
        productSlug: 'iphone-13',
        topic: 'battery and charging specifications',
        summary: 'Up to 19h video.',
        source: 'https://support.apple.com/iphone-13',
      })
      .mockResolvedValueOnce({
        productName: 'iPhone 14',
        productSlug: 'iphone-14',
        topic: 'battery and charging specifications',
        summary: 'Up to 20h video.',
        source: 'https://support.apple.com/iphone-14',
      });

    const { tools, collector } = createEkaetteChatwootTools({
      merchantId: MERCHANT_ID,
      currency: 'NGN',
      modelId: 'gpt-6-luna',
      shoppingEnabled: true,
      initialProducts: [
        makeProduct('iphone-13', 'iPhone 13'),
        makeProduct('iphone-14', 'iPhone 14'),
      ],
    });

    await tools.lookupManufacturerSpecs?.execute?.(
      {
        productSlugs: ['iphone-13', 'iphone-14'],
        topic: 'camera specifications',
      },
      execCtx
    );
    await tools.lookupManufacturerSpecs?.execute?.(
      {
        productSlugs: ['iphone-13', 'iphone-14'],
        topic: 'battery and charging specifications',
      },
      execCtx
    );

    expect(collector.specHighlights).toHaveLength(3);
  });

  it('includes parent condition in getProductVariantsAndStock for non-variant products', async () => {
    mocks.readPdpSnapshot.mockResolvedValueOnce({
      status: 'found',
      value: {
        kind: 'product',
        product: {
          id: '22222222-2222-4222-8222-222222222222',
          merchant_id: MERCHANT_ID,
          slug: 'iphone-14-single',
          name: 'iPhone 14',
          price: 620000,
          status: 'active',
          condition: 'open_box',
          has_variants: false,
          has_condition_offers: false,
          manage_stock: true,
          stock: 3,
          images: ['https://cdn.example.test/iphone-14.avif'],
          product_variants: [],
        },
      },
    });

    const { tools } = createEkaetteChatwootTools({
      merchantId: MERCHANT_ID,
      currency: 'NGN',
      modelId: 'gpt-6-luna',
      shoppingEnabled: true,
      initialProducts: [],
    });

    const result = await tools.getProductVariantsAndStock.execute?.(
      { slug: 'iphone-14-single' },
      execCtx
    );

    expect(result).toMatchObject({
      found: true,
      conditions: ['open_box'],
      priceRange: { min: 620000, max: 620000 },
    });
  });
});
