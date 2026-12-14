import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';

const mockResolveFeedMerchant = vi.fn();
const mockGenerateGoogleMerchantFeed = vi.fn();
const mockGetCachedGoogleMerchantFeedData = vi.fn();
const mockLoggerWarn = vi.fn();
const mockLoggerError = vi.fn();
const mockCacheLife = vi.fn();
const mockCacheTag = vi.fn();

vi.mock('next/cache', () => ({
  cacheLife: (...args: unknown[]) => mockCacheLife(...args),
  cacheTag: (...args: unknown[]) => mockCacheTag(...args),
}));

vi.mock('@/lib/feed-identifier', () => {
  class _MerchantNotFoundError extends Error {
    constructor(identifier: string) {
      super(`Merchant not found: ${identifier}`);
      this.name = 'MerchantNotFoundError';
    }
  }

  return {
    MerchantNotFoundError: _MerchantNotFoundError,
    resolveFeedMerchant: (...args: unknown[]) =>
      mockResolveFeedMerchant(...args),
  };
});

vi.mock('./feed-data', () => ({
  getCachedGoogleMerchantFeedData: (...args: unknown[]) =>
    mockGetCachedGoogleMerchantFeedData(...args),
}));

vi.mock('./feed-builder', () => ({
  generateGoogleMerchantFeed: (...args: unknown[]) =>
    mockGenerateGoogleMerchantFeed(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    warn: (payload: unknown) => mockLoggerWarn(payload),
    error: (payload: unknown) => mockLoggerError(payload),
  },
}));

import { MerchantNotFoundError } from '@/lib/feed-identifier';
import { generateGoogleMerchantFeedForIdentifier } from './feed-service';

beforeEach(() => {
  vi.clearAllMocks();

  mockResolveFeedMerchant.mockResolvedValue({
    id: 'merchant-1',
    business_name: 'Ogabassey',
    country: 'NG',
    payout_currency: 'NGN',
    slug: 'ogabassey',
  });

  mockGetCachedGoogleMerchantFeedData.mockResolvedValue({
    custom_domain: 'ogabassey.com',
    slug: 'ogabassey',
    products: [{ id: 'product-1', name: 'Phone' }],
    imageManifest: {},
  });

  mockGenerateGoogleMerchantFeed.mockReturnValue('<rss />');
});

describe('generateGoogleMerchantFeedForIdentifier', () => {
  it('generates feed XML for a resolved merchant identifier', async () => {
    const result = await generateGoogleMerchantFeedForIdentifier({
      identifier: 'ogabassey',
      isBySlug: true,
    });

    expect(result).toEqual({
      success: true,
      merchantId: 'merchant-1',
      xml: '<rss />',
    });
    expect(mockCacheLife).toHaveBeenCalledWith('products');
    expect(mockCacheTag).toHaveBeenCalledWith(
      'google-merchant-feed',
      'merchant-feed-merchant-1'
    );
    expect(mockResolveFeedMerchant).toHaveBeenCalledWith('ogabassey', true);
    expect(mockGetCachedGoogleMerchantFeedData).toHaveBeenCalledWith(
      'merchant-1',
      'ogabassey'
    );
    expect(mockGenerateGoogleMerchantFeed).toHaveBeenCalledWith(
      [{ id: 'product-1', name: 'Phone' }],
      expect.objectContaining({
        id: 'merchant-1',
        slug: 'ogabassey',
        custom_domain: 'ogabassey.com',
      }),
      'https://ogabassey.com',
      {}
    );
  });

  it('falls back to a slug-based base URL when custom domain is missing', async () => {
    mockGetCachedGoogleMerchantFeedData.mockResolvedValue({
      custom_domain: null,
      slug: 'ogabassey',
      products: [{ id: 'product-1', name: 'Phone' }],
      imageManifest: {},
    });
    mockGenerateGoogleMerchantFeed.mockImplementation((...args: unknown[]) => {
      const baseUrl = String(args[2]);
      return `<rss><link>${baseUrl}/phone</link></rss>`;
    });

    const result = await generateGoogleMerchantFeedForIdentifier({
      identifier: 'ogabassey',
      isBySlug: true,
    });

    expect(result).toEqual({
      success: true,
      merchantId: 'merchant-1',
      xml: '<rss><link>https://ogabassey.baci.app/phone</link></rss>',
    });
    expect(mockGenerateGoogleMerchantFeed).toHaveBeenCalledWith(
      [{ id: 'product-1', name: 'Phone' }],
      expect.objectContaining({
        slug: 'ogabassey',
        custom_domain: null,
      }),
      'https://ogabassey.baci.app',
      {}
    );
  });

  it('generates feed XML for a resolved merchant UUID', async () => {
    const result = await generateGoogleMerchantFeedForIdentifier({
      identifier: '00000000-0000-4000-8000-000000000001',
      isBySlug: false,
    });

    expect(result).toEqual({
      success: true,
      merchantId: 'merchant-1',
      xml: '<rss />',
    });
    expect(mockResolveFeedMerchant).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      false
    );
    expect(mockGetCachedGoogleMerchantFeedData).toHaveBeenCalledWith(
      'merchant-1',
      'ogabassey'
    );
    expect(mockGenerateGoogleMerchantFeed).toHaveBeenCalledWith(
      [{ id: 'product-1', name: 'Phone' }],
      expect.objectContaining({
        id: 'merchant-1',
        slug: 'ogabassey',
        custom_domain: 'ogabassey.com',
      }),
      'https://ogabassey.com',
      {}
    );
  });

  it('returns a 404 service result when the merchant is not found', async () => {
    const error = new MerchantNotFoundError('missing');
    mockResolveFeedMerchant.mockRejectedValue(error);

    const result = await generateGoogleMerchantFeedForIdentifier({
      identifier: 'missing',
      isBySlug: true,
    });

    expect(result).toEqual({
      success: false,
      status: 404,
      error: 'Merchant not found',
      cause: error,
    });
    expect(mockGenerateGoogleMerchantFeed).not.toHaveBeenCalled();
    expect(mockLoggerError).not.toHaveBeenCalled();
  });

  it('returns a 500 service result when feed data loading fails', async () => {
    const error = new Error('feed data failed');
    mockGetCachedGoogleMerchantFeedData.mockRejectedValue(error);

    const result = await generateGoogleMerchantFeedForIdentifier({
      identifier: 'ogabassey',
      isBySlug: true,
    });

    expect(result).toEqual({
      success: false,
      status: 500,
      error: 'Failed to generate feed',
      cause: error,
    });
    expect(mockLoggerError).toHaveBeenCalledWith({
      message: 'Failed to generate Google Merchant feed',
      error,
      identifier: 'ogabassey',
      isBySlug: true,
    });
    expect(mockGenerateGoogleMerchantFeed).not.toHaveBeenCalled();
  });

  it('returns a 500 service result when feed XML generation fails', async () => {
    const error = new Error('feed builder failed');
    mockGenerateGoogleMerchantFeed.mockImplementation(() => {
      throw error;
    });

    const result = await generateGoogleMerchantFeedForIdentifier({
      identifier: 'ogabassey',
      isBySlug: true,
    });

    expect(result).toEqual({
      success: false,
      status: 500,
      error: 'Failed to generate feed',
      cause: error,
    });
    expect(mockLoggerError).toHaveBeenCalledWith({
      message: 'Failed to generate Google Merchant feed',
      error,
      identifier: 'ogabassey',
      isBySlug: true,
    });
    expect(mockGetCachedGoogleMerchantFeedData).toHaveBeenCalledWith(
      'merchant-1',
      'ogabassey'
    );
  });
});

it('regression: reports a missing priced variant even when the parent has other listings', async () => {
  mockResolveFeedMerchant.mockResolvedValueOnce({
    id: OGABASSEY_MERCHANT_ID,
    slug: 'ogabassey',
    business_name: 'Ogabassey',
    gmc_variants_enabled: true,
  });
  mockGetCachedGoogleMerchantFeedData.mockResolvedValueOnce({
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
  const builder =
    await vi.importActual<typeof import('./feed-builder')>('./feed-builder');
  mockGenerateGoogleMerchantFeed.mockImplementationOnce(
    builder.generateGoogleMerchantFeed
  );
  expect(
    await generateGoogleMerchantFeedForIdentifier({
      identifier: 'ogabassey',
      isBySlug: true,
    })
  ).toMatchObject({
    success: true,
    xml: expect.stringContaining('variantId=first'),
  });
  expect(mockLoggerWarn).toHaveBeenCalledWith(
    expect.objectContaining({ missingCount: 1, variantIds: ['second'] })
  );
});
it('does not flag legitimate family-only listings', async () => {
  mockResolveFeedMerchant.mockResolvedValueOnce({
    id: OGABASSEY_MERCHANT_ID,
    slug: 'ogabassey',
    gmc_variants_enabled: false,
  });
  await generateGoogleMerchantFeedForIdentifier({
    identifier: 'ogabassey',
    isBySlug: true,
  });
  expect(mockLoggerWarn).not.toHaveBeenCalled();
});
