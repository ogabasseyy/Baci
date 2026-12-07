import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_DOMAIN, OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import {
  getDirectProductPreloadKey,
  preloadOgabasseyPdpPageImage,
  resolveKnownOgaBasseyPdpProductPreload,
  startKnownOgaBasseyPdpProductPreload,
} from './ogabassey-pdp-preload-orchestration';

const mockGetCachedProductLcpHint = vi.fn();
const mockPreloadOgabasseyPdpProductResources = vi.fn();
const mockEvaluateStorefrontSlugSafety = vi.fn();
const mockGetCachedProductRoutePrimaryImage = vi.fn();

vi.mock('@/lib/cached-data', () => ({
  getCachedProductLcpHint: (...args: unknown[]) =>
    mockGetCachedProductLcpHint(...args),
  sanitizeLookupLogValue: (value: string) => value,
}));

vi.mock(
  '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints',
  () => ({
    preloadOgabasseyPdpProductResources: (args: unknown) =>
      mockPreloadOgabasseyPdpProductResources(args),
  })
);

vi.mock('@/lib/storefront-slug-safety', () => ({
  evaluateStorefrontSlugSafety: (slug: string) =>
    mockEvaluateStorefrontSlugSafety(slug),
}));

vi.mock('./category-product-lcp-projection', () => ({
  getCachedProductRoutePrimaryImage: (product: unknown) =>
    mockGetCachedProductRoutePrimaryImage(product),
}));

describe('ogabassey-pdp-preload-orchestration', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockEvaluateStorefrontSlugSafety.mockReturnValue({ safe: true });
    mockGetCachedProductRoutePrimaryImage.mockReturnValue(
      'https://cdn.ogabassey.com/core-assets/products/iphone.avif'
    );
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it('starts the LCP hint lookup only for canonical custom-domain safe slugs and warns on rejection', async () => {
    mockGetCachedProductLcpHint.mockRejectedValueOnce(new Error('cache miss'));

    const started = startKnownOgaBasseyPdpProductPreload(
      OGABASSEY_DOMAIN,
      'iphone-15-pro-max'
    );
    expect(started.isKnownOgaBasseyCustomDomain).toBe(true);
    expect(mockGetCachedProductLcpHint).toHaveBeenCalledWith(
      OGABASSEY_MERCHANT_ID,
      'iphone-15-pro-max',
      { includeVariants: true }
    );

    await Promise.resolve();
    expect(warnSpy).toHaveBeenCalledWith(
      'Unable to prewarm OgaBassey PDP LCP hint:',
      'iphone-15-pro-max',
      expect.any(Error)
    );

    const nonCustom = startKnownOgaBasseyPdpProductPreload(
      'teststore.usebaci.com',
      'iphone-15-pro-max'
    );
    expect(nonCustom.isKnownOgaBasseyCustomDomain).toBe(false);
    expect(nonCustom.knownOgaBasseyImageLcpHintPromise).toBeNull();

    mockEvaluateStorefrontSlugSafety.mockReturnValueOnce({ safe: false });
    const unsafe = startKnownOgaBasseyPdpProductPreload(
      OGABASSEY_DOMAIN,
      'bad-bot-slug'
    );
    expect(unsafe.knownOgaBasseyImageLcpHintPromise).toBeNull();
  });

  it('resolves early LCP preload before route control with omitCdnPreconnect for canonical slugs and fallback for dotted slugs', async () => {
    const pendingRoute = new Promise<null>(() => undefined);
    const cachedHint = { id: 'prod-1' };

    const canonicalKey = await resolveKnownOgaBasseyPdpProductPreload(
      {
        isKnownOgaBasseyCustomDomain: true,
        knownOgaBasseyImageLcpHintPromise: Promise.resolve(cachedHint) as never,
        productSlug: 'iphone-15-pro-max',
      },
      pendingRoute
    );

    expect(canonicalKey).toBe(
      getDirectProductPreloadKey(
        'https://cdn.ogabassey.com/core-assets/products/iphone.avif'
      )
    );
    expect(mockPreloadOgabasseyPdpProductResources).toHaveBeenCalledWith({
      src: 'https://cdn.ogabassey.com/core-assets/products/iphone.avif',
      omitCdnPreconnect: true,
    });

    mockPreloadOgabasseyPdpProductResources.mockClear();

    await resolveKnownOgaBasseyPdpProductPreload(
      {
        isKnownOgaBasseyCustomDomain: true,
        knownOgaBasseyImageLcpHintPromise: Promise.resolve(cachedHint) as never,
        productSlug: 'iphone-v1.2',
      },
      pendingRoute
    );

    expect(mockPreloadOgabasseyPdpProductResources).toHaveBeenCalledWith({
      src: 'https://cdn.ogabassey.com/core-assets/products/iphone.avif',
    });
  });

  it('returns null when route control wins or early preload throws', async () => {
    const pendingHint = new Promise<null>(() => undefined);
    const winnerKey = await resolveKnownOgaBasseyPdpProductPreload(
      {
        isKnownOgaBasseyCustomDomain: true,
        knownOgaBasseyImageLcpHintPromise: pendingHint as never,
        productSlug: 'iphone-15-pro-max',
      },
      Promise.resolve(null)
    );
    expect(winnerKey).toBeNull();
    expect(mockPreloadOgabasseyPdpProductResources).not.toHaveBeenCalled();

    mockPreloadOgabasseyPdpProductResources.mockImplementationOnce(() => {
      throw new Error('preload failed');
    });
    const failedKey = await resolveKnownOgaBasseyPdpProductPreload(
      {
        isKnownOgaBasseyCustomDomain: true,
        knownOgaBasseyImageLcpHintPromise: Promise.resolve({
          id: 'prod-1',
        }) as never,
        productSlug: 'iphone-15-pro-max',
      },
      new Promise<null>(() => undefined)
    );
    expect(failedKey).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(
      'Unable to preload OgaBassey PDP resources early:',
      'iphone-15-pro-max',
      expect.any(Error)
    );
  });

  it('dedupes page image preload against early preloads and retains runtime preconnect outside edge header rules', () => {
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
