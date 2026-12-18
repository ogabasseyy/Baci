import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_DOMAIN } from '@/config/ogabassey';
import { getDirectProductPreloadKey } from './direct-product-preload-key';
import { preloadOgabasseyPdpPageImage } from './preload-ogabassey-pdp-page-image';

const mockPreloadOgabasseyPdpProductResources = vi.fn();

vi.mock('@/lib/cached-data', () => ({
  sanitizeLookupLogValue: (value: string) => value,
}));

vi.mock(
  '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints',
  () => ({
    preloadOgabasseyPdpProductResources: (args: unknown) =>
      mockPreloadOgabasseyPdpProductResources(args),
  })
);

describe('preloadOgabasseyPdpPageImage', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it('dedupes matching early preloads and omits CDN preconnect only for covered edge routes', () => {
    const src = 'https://cdn.ogabassey.com/core-assets/products/iphone.avif';

    preloadOgabasseyPdpPageImage({
      preloadedProductResourceKey: getDirectProductPreloadKey(src),
      productImage: src,
      productSlug: 'iphone-15-pro-max',
      slug: OGABASSEY_DOMAIN,
    });
    expect(mockPreloadOgabasseyPdpProductResources).not.toHaveBeenCalled();

    preloadOgabasseyPdpPageImage({
      preloadedProductResourceKey: null,
      productImage: src,
      productSlug: 'iphone-15-pro-max',
      slug: OGABASSEY_DOMAIN,
    });
    expect(mockPreloadOgabasseyPdpProductResources).toHaveBeenCalledWith({
      src,
      omitCdnPreconnect: true,
    });

    mockPreloadOgabasseyPdpProductResources.mockClear();

    preloadOgabasseyPdpPageImage({
      preloadedProductResourceKey: null,
      productImage: src,
      productSlug: 'iphone-15-pro-max',
      slug: 'teststore.usebaci.com',
    });
    expect(mockPreloadOgabasseyPdpProductResources).toHaveBeenCalledWith({
      src,
    });
  });

  it('logs a warning cleanly when preloading throws', () => {
    const src = 'https://cdn.ogabassey.com/core-assets/products/iphone.avif';
    mockPreloadOgabasseyPdpProductResources.mockImplementationOnce(() => {
      throw new Error('preload error');
    });

    preloadOgabasseyPdpPageImage({
      preloadedProductResourceKey: null,
      productImage: src,
      productSlug: 'iphone-v1.2',
      slug: OGABASSEY_DOMAIN,
    });

    expect(warnSpy).toHaveBeenCalledWith(
      'Unable to preload OgaBassey PDP resources early:',
      'iphone-v1.2',
      expect.any(Error)
    );
  });
});
