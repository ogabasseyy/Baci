import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSlugForCustomDomain } from '@/lib/domain-cache-simple';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { resolveStorefrontProductSlugResolution } from '@/lib/storefront-product-slug-membership';
import { proxy } from './proxy';

vi.mock('@/lib/domain-cache-simple', () => ({
  getCustomDomainForSlug: vi.fn().mockResolvedValue(null),
  getSlugForCustomDomain: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/supabase/middleware', () => ({
  updateSession: vi.fn().mockResolvedValue({ response: undefined, user: null }),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
}));
vi.mock('@/lib/storefront-product-slug-membership', () => ({
  resolveStorefrontProductSlugResolution: vi
    .fn()
    .mockResolvedValue({ kind: 'present-or-unknown' }),
}));

const CUSTOM_DOMAIN = 'ogabassey.com';
const MERCHANT_SLUG = 'zorvexa';

describe('reserving a route segment must not spill into unrelated proxy paths', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveStorefrontProductSlugResolution).mockResolvedValue({
      kind: 'present-or-unknown',
    });
  });

  /**
   * `unlock-orders` belongs in RETIRED_SLUG_STRIP_LIVE_PAGE_SEGMENTS, NOT in
   * RESERVED_STOREFRONT_SEGMENTS. The reserved set additionally drives
   * merchant-slug validity, the metadata-cache partition, and the PDP
   * hard-404 / canonical-308 helpers, so reserving it there would penalise a
   * merchant or a product that legitimately carries that slug.
   */
  it('keeps the storefront-home CDN policy for a merchant slugged unlock-orders', async () => {
    vi.mocked(getSlugForCustomDomain).mockResolvedValue(null);
    vi.mocked(getCurrentSlugForAlias).mockResolvedValue(null);
    const request = new NextRequest('https://usebaci.com/unlock-orders');
    request.headers.set('host', 'usebaci.com');

    const response = await proxy(request);

    expect(response.headers.get('Cache-Control')).toBe(
      'public, max-age=0, must-revalidate'
    );
    expect(response.headers.get('Vercel-CDN-Cache-Control')).toBe(
      'max-age=300, stale-while-revalidate=86400'
    );
  });

  it('still rewrites the retired-alias API subtree for unlock-orders', async () => {
    // The live page owns the exact /unlock-orders path, never an /api subtree.
    // Excluding the prefix from the API branch would break stale same-origin
    // calls like custom.example/unlock-orders/api/storefront/customer.
    vi.mocked(getSlugForCustomDomain).mockResolvedValue(MERCHANT_SLUG);
    vi.mocked(getCurrentSlugForAlias).mockImplementation(
      async (slug: string) => (slug === 'unlock-orders' ? MERCHANT_SLUG : null)
    );
    const request = new NextRequest(
      `https://${CUSTOM_DOMAIN}/unlock-orders/api/storefront/customer`
    );
    request.headers.set('host', CUSTOM_DOMAIN);

    const response = await proxy(request);

    expect(response.headers.get('x-middleware-rewrite')).toBe(
      `https://${CUSTOM_DOMAIN}/api/storefront/customer`
    );
    expect(response.headers.get('x-middleware-request-x-custom-domain')).toBe(
      CUSTOM_DOMAIN
    );
    expect(response.headers.get('x-middleware-request-x-merchant-domain')).toBe(
      CUSTOM_DOMAIN
    );
  });

  it('still classifies a PDP whose CATEGORY is slugged unlock-orders', async () => {
    vi.mocked(getSlugForCustomDomain).mockResolvedValue(MERCHANT_SLUG);
    vi.mocked(getCurrentSlugForAlias).mockResolvedValue(null);
    const request = new NextRequest(
      `https://${CUSTOM_DOMAIN}/unlock-orders/some-product`
    );
    request.headers.set('host', CUSTOM_DOMAIN);
    const cachedPdpResponse = await proxy(request);

    expect(cachedPdpResponse.headers.get('Cache-Control')).toBe(
      'public, max-age=0, must-revalidate'
    );
    expect(cachedPdpResponse.headers.get('Vercel-CDN-Cache-Control')).toBe(
      'max-age=1800, stale-while-revalidate=86400'
    );

    vi.mocked(resolveStorefrontProductSlugResolution).mockResolvedValue({
      kind: 'missing',
    });
    const missingProductRequest = new NextRequest(
      `https://${CUSTOM_DOMAIN}/unlock-orders/some-product`
    );
    missingProductRequest.headers.set('host', CUSTOM_DOMAIN);
    const missingProductResponse = await proxy(missingProductRequest);

    expect(resolveStorefrontProductSlugResolution).toHaveBeenCalledWith(
      expect.objectContaining({ productSlug: 'some-product' })
    );
    expect(missingProductResponse.status).toBe(404);
  });

  it('still treats a PRODUCT slugged unlock-orders as a product URL', async () => {
    vi.mocked(getSlugForCustomDomain).mockResolvedValue(MERCHANT_SLUG);
    vi.mocked(getCurrentSlugForAlias).mockResolvedValue(null);
    vi.mocked(resolveStorefrontProductSlugResolution).mockResolvedValue({
      kind: 'missing',
    });
    const request = new NextRequest(
      `https://${CUSTOM_DOMAIN}/products/unlock-orders`
    );
    request.headers.set('host', CUSTOM_DOMAIN);

    const response = await proxy(request);

    expect(resolveStorefrontProductSlugResolution).toHaveBeenCalledWith(
      expect.objectContaining({ productSlug: 'unlock-orders' })
    );
    expect(response.status).toBe(404);
  });
});
