import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./custom-domain-alias-routing', () => ({
  runCustomDomainAliasRouting: vi.fn().mockResolvedValue(null),
  runCustomDomainCurrentSlugCanonicalization: vi.fn(() => null),
}));
vi.mock('./custom-domain-api-routing', () => ({
  runCustomDomainApiRouting: vi.fn().mockResolvedValue(null),
}));
vi.mock('./storefront-preflight', () => ({
  runStorefrontPreflight: vi.fn().mockResolvedValue(null),
}));

import { runCustomDomainAliasRouting } from './custom-domain-alias-routing';
import { runCustomDomainRouting } from './custom-domain-routing';
import { runStorefrontPreflight } from './storefront-preflight';

describe('custom-domain routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(runStorefrontPreflight).mockResolvedValue(null);
    vi.mocked(runCustomDomainAliasRouting).mockResolvedValue(null);
  });
  it('keeps an already prefixed custom-domain path internal while forwarding merchant context', async () => {
    const response = await runCustomDomainRouting(
      new NextRequest('https://shop.example/shop.example/products'),
      '/shop.example/products',
      'shop.example',
      'Mozilla',
      {
        domain: 'shop.example',
        domainMerchantSlug: 'shop',
        domainPathSegments: ['shop.example', 'products'],
        normalizedRequestHost: 'shop.example',
        requestHostHadWww: false,
      }
    );
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-request-x-custom-domain')).toBe(
      'shop.example'
    );
  });
  it('does not widen custom-domain policy without an authenticated owner', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('OXYGEN_STAGING_HOSTED_HOSTS', 'frame.example.test');
    vi.stubEnv('OXYGEN_STAGING_SELFIE_HOSTS', 'frame.example.test');
    try {
      const path = '/checkout';
      const context = {
        domain: 'shop.example',
        domainMerchantSlug: 'shop',
        domainPathSegments: ['checkout'],
        normalizedRequestHost: 'shop.example',
        requestHostHadWww: false,
      };
      for (const [query, expected] of [
        ['', false],
        ['?oxygenOrderId=6974e8cc-4e90-4ca9-b2cf-aa2abaf461df', false],
      ] as const) {
        const request = new NextRequest(`https://shop.example${path}${query}`);
        const response = await runCustomDomainRouting(
          request,
          path,
          'shop.example',
          'Mozilla',
          context
        );
        expect(
          response.headers
            .get('Content-Security-Policy')
            ?.includes('https://frame.example.test')
        ).toBe(expected);
        expect(
          response.headers
            .get('Permissions-Policy')
            ?.includes('https://frame.example.test')
        ).toBe(expected);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('skips retired-alias lookup on valid category/product hits and runs it on 404 fallback', async () => {
    const context = {
      domain: 'shop.example',
      domainMerchantSlug: 'new-shop',
      normalizedRequestHost: 'shop.example',
      requestHostHadWww: false,
      domainPathSegments: ['phones', 'iphone-16'],
    };

    vi.mocked(runStorefrontPreflight).mockImplementationOnce(
      ({ onPdpConfirmedLive }) => {
        onPdpConfirmedLive?.();
        return Promise.resolve(null);
      }
    );
    const validRes = await runCustomDomainRouting(
      new NextRequest('https://shop.example/phones/iphone-16', {
        headers: { accept: 'text/html' },
      }),
      '/phones/iphone-16',
      'shop.example',
      'Mozilla',
      context
    );
    expect(validRes.status).toBe(200);
    expect(runCustomDomainAliasRouting).not.toHaveBeenCalled();

    vi.mocked(runStorefrontPreflight).mockResolvedValueOnce(
      new NextResponse(null, { status: 404 })
    );
    const redirectRes = NextResponse.redirect(
      'https://shop.example/iphone-16',
      301
    );
    vi.mocked(runCustomDomainAliasRouting).mockResolvedValueOnce(redirectRes);

    const fallbackRes = await runCustomDomainRouting(
      new NextRequest('https://shop.example/old-shop/iphone-16', {
        headers: { accept: 'text/html' },
      }),
      '/old-shop/iphone-16',
      'shop.example',
      'Mozilla',
      { ...context, domainPathSegments: ['old-shop', 'iphone-16'] }
    );
    expect(runCustomDomainAliasRouting).toHaveBeenCalledTimes(1);
    expect(fallbackRes.status).toBe(301);
  });

  it('preserves retired-alias fallback on unchecked 3-segment paths and router-data requests', async () => {
    const context = {
      domain: 'shop.example',
      domainMerchantSlug: 'new-shop',
      normalizedRequestHost: 'shop.example',
      requestHostHadWww: false,
      domainPathSegments: ['old-shop', 'products', 'iphone-16'],
    };

    const redirect3Seg = NextResponse.redirect(
      'https://shop.example/products/iphone-16',
      301
    );
    vi.mocked(runCustomDomainAliasRouting).mockResolvedValueOnce(redirect3Seg);

    const res3Seg = await runCustomDomainRouting(
      new NextRequest('https://shop.example/old-shop/products/iphone-16', {
        headers: { accept: 'text/html' },
      }),
      '/old-shop/products/iphone-16',
      'shop.example',
      'Mozilla',
      context
    );
    expect(runCustomDomainAliasRouting).toHaveBeenCalledTimes(1);
    expect(res3Seg.status).toBe(301);

    const redirectPrefetch = NextResponse.redirect(
      'https://shop.example/summer-sale',
      301
    );
    vi.mocked(runCustomDomainAliasRouting).mockResolvedValueOnce(
      redirectPrefetch
    );

    const resPrefetch = await runCustomDomainRouting(
      new NextRequest('https://shop.example/old-shop/summer-sale', {
        headers: { 'next-router-prefetch': '1', rsc: '1' },
      }),
      '/old-shop/summer-sale',
      'shop.example',
      'Mozilla',
      { ...context, domainPathSegments: ['old-shop', 'summer-sale'] }
    );
    expect(runCustomDomainAliasRouting).toHaveBeenCalledTimes(2);
    expect(resPrefetch.status).toBe(301);
  });

  it('still checks retired-alias redirects when preflight returns 410', async () => {
    const context = {
      domain: 'shop.example',
      domainMerchantSlug: 'new-shop',
      normalizedRequestHost: 'shop.example',
      requestHostHadWww: false,
      domainPathSegments: ['old-shop', 'iphone-16'],
    };
    vi.mocked(runStorefrontPreflight).mockResolvedValueOnce(
      new NextResponse(null, { status: 410 })
    );
    vi.mocked(runCustomDomainAliasRouting).mockResolvedValueOnce(
      NextResponse.redirect('https://shop.example/iphone-16', 301)
    );

    const res = await runCustomDomainRouting(
      new NextRequest('https://shop.example/old-shop/iphone-16'),
      '/old-shop/iphone-16',
      'shop.example',
      'Googlebot/2.1',
      context
    );

    expect(runCustomDomainAliasRouting).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(301);
  });

  it('preserves retired-alias redirects on unchecked or fail-open 2-segment null preflight paths', async () => {
    const context = {
      domain: 'shop.example',
      domainMerchantSlug: 'new-shop',
      normalizedRequestHost: 'shop.example',
      requestHostHadWww: false,
      domainPathSegments: ['old-shop', 'cart'],
    };
    vi.mocked(runStorefrontPreflight).mockResolvedValueOnce(null);
    vi.mocked(runCustomDomainAliasRouting).mockResolvedValueOnce(
      NextResponse.redirect('https://shop.example/cart', 301)
    );

    const res = await runCustomDomainRouting(
      new NextRequest('https://shop.example/old-shop/cart', {
        headers: { accept: 'text/html' },
      }),
      '/old-shop/cart',
      'shop.example',
      'Mozilla',
      context
    );

    expect(runCustomDomainAliasRouting).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(301);
  });

  it('prefers retired-alias 301 over non-404 preflight redirects such as 308', async () => {
    const context = {
      domain: 'shop.example',
      domainMerchantSlug: 'new-shop',
      normalizedRequestHost: 'shop.example',
      requestHostHadWww: false,
      domainPathSegments: ['old-shop', 'iphone-16'],
    };
    vi.mocked(runStorefrontPreflight).mockResolvedValueOnce(
      NextResponse.redirect('https://shop.example/phones/iphone-16', 308)
    );
    vi.mocked(runCustomDomainAliasRouting).mockResolvedValueOnce(
      NextResponse.redirect('https://shop.example/iphone-16', 301)
    );

    const res = await runCustomDomainRouting(
      new NextRequest('https://shop.example/old-shop/iphone-16', {
        headers: { accept: 'text/html' },
      }),
      '/old-shop/iphone-16',
      'shop.example',
      'Mozilla',
      context
    );

    expect(runCustomDomainAliasRouting).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(301);
  });

  it('negotiates Accept: text/markdown to route-specific /api/llm mirrors with Vary: Accept', async () => {
    const context = {
      domain: 'ogabassey.com',
      domainMerchantSlug: 'ogabassey',
      normalizedRequestHost: 'ogabassey.com',
      requestHostHadWww: false,
      domainPathSegments: ['smartphones', 'iphone-16'],
    };

    const pdpRes = await runCustomDomainRouting(
      new NextRequest('https://ogabassey.com/smartphones/iphone-16', {
        headers: { accept: 'text/markdown' },
      }),
      '/smartphones/iphone-16',
      'ogabassey.com',
      'is-agentic/1.0',
      context
    );
    expect(pdpRes.headers.get('x-middleware-rewrite')).toBe(
      'https://ogabassey.com/api/llm/ogabassey/smartphones/iphone-16'
    );
    expect(pdpRes.headers.get('Vary')).toContain('Accept');
    expect(pdpRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(pdpRes.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    expect(pdpRes.headers.get('Content-Security-Policy')).toContain(
      "default-src 'self'"
    );
    expect(pdpRes.headers.get('Cache-Control')).toBeNull();

    const homeRes = await runCustomDomainRouting(
      new NextRequest('https://ogabassey.com/', {
        headers: { accept: 'text/markdown' },
      }),
      '/',
      'ogabassey.com',
      'is-agentic/1.0',
      { ...context, domainPathSegments: [] }
    );
    expect(homeRes.headers.get('x-middleware-rewrite')).toBe(
      'https://ogabassey.com/api/llm/ogabassey'
    );
    expect(homeRes.headers.get('Vary')).toContain('Accept');

    const returnsRes = await runCustomDomainRouting(
      new NextRequest('https://ogabassey.com/returns', {
        headers: { accept: 'text/markdown' },
      }),
      '/returns',
      'ogabassey.com',
      'is-agentic/1.0',
      { ...context, domainPathSegments: ['returns'] }
    );
    const returnsRewrite = returnsRes.headers.get('x-middleware-rewrite') ?? '';
    expect(new URL(returnsRewrite).pathname).toBe('/ogabassey.com/returns');
    expect(returnsRewrite).not.toContain('/api/llm/');

    const paginatedCategoryRes = await runCustomDomainRouting(
      new NextRequest('https://ogabassey.com/smartphones?page=2', {
        headers: { accept: 'text/markdown' },
      }),
      '/smartphones',
      'ogabassey.com',
      'is-agentic/1.0',
      { ...context, domainPathSegments: ['smartphones'] }
    );
    const paginatedRewrite =
      paginatedCategoryRes.headers.get('x-middleware-rewrite') ?? '';
    expect(new URL(paginatedRewrite).pathname).toBe(
      '/ogabassey.com/smartphones'
    );
    expect(paginatedRewrite).not.toContain('/api/llm/');

    const htmlRes = await runCustomDomainRouting(
      new NextRequest('https://ogabassey.com/about', {
        headers: { accept: 'text/html' },
      }),
      '/about',
      'ogabassey.com',
      'Mozilla/5.0',
      { ...context, domainPathSegments: ['about'] }
    );
    expect(htmlRes.headers.get('Vary')).toContain('Accept');
    expect(htmlRes.headers.get('Vary')).toContain(
      'x-baci-metadata-cache-bucket'
    );
  });

  it('rewrites direct .md and negotiated text/markdown identically when domainMerchantSlug is unresolved', async () => {
    const unresolvedContext = {
      domain: 'acme-custom.example',
      domainMerchantSlug: null,
      normalizedRequestHost: 'acme-custom.example',
      requestHostHadWww: false,
      domainPathSegments: ['about.md'],
    };

    const directMdRes = await runCustomDomainRouting(
      new NextRequest('https://acme-custom.example/about.md'),
      '/about.md',
      'acme-custom.example',
      'is-agentic/1.0',
      unresolvedContext
    );
    expect(directMdRes.headers.get('x-middleware-rewrite')).toBe(
      'https://acme-custom.example/api/llm/acme-custom.example/about'
    );
    expect(directMdRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(directMdRes.headers.get('Content-Security-Policy')).toContain(
      "default-src 'self'"
    );

    const negotiatedRes = await runCustomDomainRouting(
      new NextRequest('https://acme-custom.example/about', {
        headers: { accept: 'text/markdown' },
      }),
      '/about',
      'acme-custom.example',
      'is-agentic/1.0',
      { ...unresolvedContext, domainPathSegments: ['about'] }
    );
    expect(negotiatedRes.headers.get('x-middleware-rewrite')).toBe(
      'https://acme-custom.example/api/llm/acme-custom.example/about'
    );
    expect(negotiatedRes.headers.get('Vary')).toContain('Accept');
  });

  it('returns 404 instead of rewriting explicit .md URLs with query strings or HTML-only segments on custom domains', async () => {
    for (const [url, segments] of [
      ['https://ogabassey.com/phones.md?page=2', ['phones.md']],
      ['https://ogabassey.com/cart.md', ['cart.md']],
      [
        'https://ogabassey.com/smartphones/brands/apple.md',
        ['smartphones', 'brands', 'apple.md'],
      ],
    ] as const) {
      const req = new NextRequest(url);
      const res = await runCustomDomainRouting(
        req,
        req.nextUrl.pathname,
        'ogabassey.com',
        'is-agentic/1.0',
        {
          domain: 'ogabassey.com',
          domainMerchantSlug: 'ogabassey',
          normalizedRequestHost: 'ogabassey.com',
          requestHostHadWww: false,
          domainPathSegments: [...segments],
        }
      );
      expect(res.status).toBe(404);
      expect(res.headers.get('x-middleware-rewrite')).toBeNull();
      expect(res.headers.get('Content-Type')).toBe(
        'text/markdown; charset=utf-8'
      );
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('Vary')).toContain('Accept');
    }
  });

  it('handles uppercase .MD paths and skips non-GET/HEAD explicit .md requests on custom domains', async () => {
    const context = {
      domain: 'ogabassey.com',
      domainMerchantSlug: 'ogabassey',
      normalizedRequestHost: 'ogabassey.com',
      requestHostHadWww: false,
      domainPathSegments: ['about.MD'],
    };

    const upperAboutRes = await runCustomDomainRouting(
      new NextRequest('https://ogabassey.com/about.MD'),
      '/about.MD',
      'ogabassey.com',
      'is-agentic/1.0',
      context
    );
    expect(upperAboutRes.headers.get('x-middleware-rewrite')).toBe(
      'https://ogabassey.com/api/llm/ogabassey/about'
    );

    const upperCartRes = await runCustomDomainRouting(
      new NextRequest('https://ogabassey.com/cart.MD'),
      '/cart.MD',
      'ogabassey.com',
      'is-agentic/1.0',
      { ...context, domainPathSegments: ['cart.MD'] }
    );
    expect(upperCartRes.status).toBe(404);
    expect(upperCartRes.headers.get('Content-Type')).toBe(
      'text/markdown; charset=utf-8'
    );

    const postRes = await runCustomDomainRouting(
      new NextRequest('https://ogabassey.com/about.md', { method: 'POST' }),
      '/about.md',
      'ogabassey.com',
      'is-agentic/1.0',
      { ...context, domainPathSegments: ['about.md'] }
    );
    expect(postRes.headers.get('x-middleware-rewrite')).not.toContain(
      '/api/llm/'
    );

    const mixedCaseExplicitRes = await runCustomDomainRouting(
      new NextRequest('https://ogabassey.com/About.MD'),
      '/About.MD',
      'ogabassey.com',
      'is-agentic/1.0',
      { ...context, domainPathSegments: ['About.MD'] }
    );
    expect(mixedCaseExplicitRes.headers.get('x-middleware-rewrite')).toBe(
      'https://ogabassey.com/api/llm/ogabassey/about'
    );

    const mixedCaseNegotiatedRes = await runCustomDomainRouting(
      new NextRequest('https://ogabassey.com/About', {
        headers: { accept: 'text/markdown' },
      }),
      '/About',
      'ogabassey.com',
      'is-agentic/1.0',
      { ...context, domainPathSegments: ['About'] }
    );
    expect(mixedCaseNegotiatedRes.headers.get('x-middleware-rewrite')).toBe(
      'https://ogabassey.com/api/llm/ogabassey/about'
    );
  });

  it('passes the insurance sdk-claim bridge straight through on custom domains', async () => {
    const response = await runCustomDomainRouting(
      new NextRequest('https://ogabassey.com/insurance/sdk-claim?token=abc'),
      '/insurance/sdk-claim',
      'ogabassey.com',
      'Mozilla',
      {
        domain: 'ogabassey.com',
        domainMerchantSlug: 'ogabassey',
        normalizedRequestHost: 'ogabassey.com',
        requestHostHadWww: false,
        domainPathSegments: ['insurance', 'sdk-claim'],
      }
    );

    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-custom-domain')).toBe(
      'ogabassey.com'
    );
    expect(response.headers.get('Permissions-Policy')).toContain(
      'https://sdk.mycover.ai'
    );
  });
});
