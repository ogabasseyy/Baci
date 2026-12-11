import { beforeEach, describe, expect, it, vi } from 'vitest';

const { scheduleNewProductCachesMock } = vi.hoisted(() => ({
  scheduleNewProductCachesMock: vi.fn(),
}));

vi.mock('@/app/api/products/schedule-new-product-caches', () => ({
  scheduleNewProductCaches: scheduleNewProductCachesMock,
}));

import { reissueMerchantAgentProductCachePurge } from './cache-purge';

describe('reissueMerchantAgentProductCachePurge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('forwards explicit slug, merchantSlug, category, and images to scheduleNewProductCaches', () => {
    reissueMerchantAgentProductCachePurge({
      merchantId: 'm-1',
      merchantSlug: 'pilot-store',
      productId: 'p-1',
      slug: '  iphone-15-pro  ',
      name: 'iPhone 15 Pro',
      category: 'Phones',
      images: [{ url: 'https://cdn.example.com/1.jpg' }],
    });

    expect(scheduleNewProductCachesMock).toHaveBeenCalledWith({
      merchantId: 'm-1',
      merchantSlug: 'pilot-store',
      productId: 'p-1',
      slug: 'iphone-15-pro',
      name: 'iPhone 15 Pro',
      category: 'Phones',
      images: [{ url: 'https://cdn.example.com/1.jpg' }],
    });
  });

  it('applies safe fallbacks when slug, merchantSlug, category, or images are absent', () => {
    reissueMerchantAgentProductCachePurge({
      merchantId: 'm-2',
      merchantSlug: '',
      productId: 'p-2',
      slug: '   ',
      name: 'USB-C Cable',
    });

    expect(scheduleNewProductCachesMock).toHaveBeenCalledWith({
      merchantId: 'm-2',
      merchantSlug: undefined,
      productId: 'p-2',
      slug: 'p-2',
      name: 'USB-C Cable',
      category: null,
      images: [],
    });
  });
});
