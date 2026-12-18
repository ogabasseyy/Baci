import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDirectProductPreloadKey } from './direct-product-preload-key';
import { resolveKnownOgaBasseyPdpProductPreload } from './resolve-ogabassey-pdp-product-preload';

const mockPreloadOgabasseyPdpProductResources = vi.fn();
const mockGetCachedProductRoutePrimaryImage = vi.fn();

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

vi.mock('./category-product-lcp-projection', () => ({
  getCachedProductRoutePrimaryImage: (product: unknown) =>
    mockGetCachedProductRoutePrimaryImage(product),
}));

describe('resolveKnownOgaBasseyPdpProductPreload', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockGetCachedProductRoutePrimaryImage.mockReturnValue(
      'https://cdn.ogabassey.com/core-assets/products/iphone.avif'
    );
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it('preloads when the LCP hint wins and retains fallback preconnect on dotted slugs', async () => {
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
      productId: 'prod-1',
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
      productId: 'prod-1',
      src: 'https://cdn.ogabassey.com/core-assets/products/iphone.avif',
    });
  });

  it('returns null when route control wins or preloading throws', async () => {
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
});
