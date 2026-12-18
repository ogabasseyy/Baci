import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_DOMAIN, OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { startKnownOgaBasseyPdpProductPreload } from './start-ogabassey-pdp-product-preload';

const mockGetCachedProductLcpHint = vi.fn();
const mockEvaluateStorefrontSlugSafety = vi.fn();

vi.mock('@/lib/cached-data', () => ({
  getCachedProductLcpHint: (...args: unknown[]) =>
    mockGetCachedProductLcpHint(...args),
  sanitizeLookupLogValue: (value: string) => value,
}));

vi.mock('@/lib/storefront-slug-safety', () => ({
  evaluateStorefrontSlugSafety: (slug: string) =>
    mockEvaluateStorefrontSlugSafety(slug),
}));

describe('startKnownOgaBasseyPdpProductPreload', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockEvaluateStorefrontSlugSafety.mockReturnValue({ safe: true });
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it('starts lookup for canonical custom-domain safe slugs and logs rejections', async () => {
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
  });

  it('skips lookup for non-custom domains or unsafe slugs', () => {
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
    expect(mockGetCachedProductLcpHint).not.toHaveBeenCalled();
  });
});
