import { NextRequest, NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { proxy } from './proxy';

vi.mock('@/lib/supabase/middleware', () => ({
  updateSession: vi.fn().mockResolvedValue({
    supabaseResponse: NextResponse.next(),
    user: null,
  }),
}));

vi.mock('@/lib/domain-cache-simple', () => ({
  getCustomDomainForSlug: vi.fn().mockResolvedValue(null),
  getSlugForCustomDomain: vi.fn().mockResolvedValue('ogabassey'),
}));

vi.mock('@/lib/reverse-domain-cache', () => ({
  isRecentlyConfirmedDomainSlug: vi.fn().mockReturnValue(false),
  isRecentlyUnmappedCustomDomain: vi.fn().mockReturnValue(false),
}));

vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/env', () => ({
  getSupabaseUrl: () => 'https://example.supabase.co',
  getSupabaseAnonKey: () => 'anon-key',
}));

vi.mock('@/lib/internal-api-secret', () => ({
  getInternalApiSecret: () => 'test-internal-secret',
}));

vi.mock('@/lib/storefront-product-slug-membership', () => ({
  resolveStorefrontProductSlugResolution: vi
    .fn()
    .mockResolvedValue({ kind: 'present-or-unknown' }),
}));

vi.mock('@/lib/storefront-product-canonical-redirect', () => ({
  getStorefrontProductCanonicalRedirectResult: vi
    .fn()
    .mockResolvedValue({ kind: 'unknown' }),
}));

vi.mock('@/lib/storefront-blog-post-status', () => ({
  resolveStorefrontBlogPostStatus: vi
    .fn()
    .mockResolvedValue({ kind: 'present-or-unknown' }),
}));

vi.mock('@/lib/storefront-compare-hub-status', () => ({
  resolveStorefrontCompareHubStatus: vi
    .fn()
    .mockResolvedValue({ kind: 'renderable-or-unknown' }),
}));

vi.mock('@/lib/storefront-blog-listing-status', () => ({
  resolveStorefrontBlogListingStatus: vi
    .fn()
    .mockResolvedValue({ kind: 'noop' }),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockReturnValue({
    allowed: true,
    limit: 100,
    remaining: 99,
    resetTime: 1_800_000_000_000,
  }),
  createRateLimitResponse: vi
    .fn()
    .mockReturnValue(new NextResponse('Too Many Requests', { status: 429 })),
}));

describe('proxy metadata-blocking bot vs human cache isolation', () => {
  it.each([
    {
      expectedCdnCacheControl:
        'max-age=3600, stale-while-revalidate=86400, stale-if-error=86400',
      label: 'Chrome on home',
      url: 'https://ogabassey.com/',
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    },
    {
      expectedCdnCacheControl:
        'max-age=1800, stale-while-revalidate=86400, stale-if-error=86400',
      label: 'Safari on PDP',
      url: 'https://ogabassey.com/smartphones/samsung-galaxy-z-fold-4',
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    },
  ])('keeps $label bfcache-safe and CDN-cacheable', async ({
    expectedCdnCacheControl,
    url,
    userAgent,
  }) => {
    const req = new NextRequest(url);
    req.headers.set('host', new URL(url).host);
    req.headers.set('user-agent', userAgent);

    const res = await proxy(req);

    expect(res.headers.get('Cache-Control')).toBe(
      'public, max-age=0, must-revalidate'
    );
    expect(res.headers.get('CDN-Cache-Control')).toBe(expectedCdnCacheControl);
    expect(res.headers.get('Vercel-Cache-Tag')).toBe('ph:ogabassey.com');
  });

  it.each([
    {
      label: 'Googlebot on home',
      url: 'https://ogabassey.com/',
      userAgent:
        'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    },
    {
      label: 'SemrushBot on PDP',
      url: 'https://ogabassey.com/smartphones/samsung-galaxy-z-fold-4',
      userAgent:
        'Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)',
    },
    {
      label: 'GPTBot on category',
      url: 'https://ogabassey.com/smartphones',
      userAgent: 'GPTBot/1.1 (+https://openai.com/gptbot)',
    },
    {
      label: 'Chrome-Lighthouse on home',
      url: 'https://ogabassey.com/',
      userAgent:
        'Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse',
    },
    {
      label: 'SemrushBot on compare listing',
      url: 'https://ogabassey.com/smartphones/compare/iphone-15-vs-samsung-s24',
      userAgent:
        'Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)',
    },
  ])('does not emit a cacheable CDN-Cache-Control for metadata-blocking $label', async ({
    url,
    userAgent,
  }) => {
    const req = new NextRequest(url);
    req.headers.set('host', new URL(url).host);
    req.headers.set('user-agent', userAgent);

    const res = await proxy(req);

    expect(res.headers.get('CDN-Cache-Control')).toBe('private, no-store');
    expect(res.headers.get('CDN-Cache-Control')).not.toContain('max-age');
    expect(res.headers.get('Vercel-CDN-Cache-Control')).toBeNull();
    expect(res.headers.get('Vercel-Cache-Tag')).toBeNull();
    expect(res.headers.get('Cache-Control')).toBe(
      'private, no-store, max-age=0, must-revalidate'
    );
    expect(
      res.headers.get('x-middleware-request-x-baci-metadata-cache-bucket')
    ).toBe('metadata-blocking');
  });
});
