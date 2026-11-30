import { NextRequest, NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { installExperienceExecutionOrigin } from '@/lib/experience/execution-origin-runtime';
import { applySecurityHeaders } from './response-headers';

describe('proxy response headers', () => {
  it.each([
    ['session', '', 'GET', 'sb-project-auth-token=session'],
    ['query', '?_rsc=hash', 'GET', ''],
    ['mutation', '', 'POST', ''],
  ])('clears stale CDN headers for rejected %s nested listings', (_, query, method, cookie) => {
    const pathname = '/smartphones/best-under/500000';
    const response = applySecurityHeaders(
      NextResponse.next({
        headers: {
          'CDN-Cache-Control': 'max-age=3600',
          'Vercel-CDN-Cache-Control': 'max-age=300',
          'Vercel-Cache-Tag': 'stale-tag',
        },
      }),
      pathname,
      'Mozilla',
      'storefront',
      false,
      undefined,
      new NextRequest(`https://ogabassey.com${pathname}${query}`, {
        method,
        headers: { cookie },
      }),
      'ogabassey.com'
    );
    expect(response.headers.get('Cache-Control')).toBe(
      'private, no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('CDN-Cache-Control')).toBeNull();
    expect(response.headers.get('Vercel-CDN-Cache-Control')).toBeNull();
    expect(response.headers.get('Vercel-Cache-Tag')).toBeNull();
    if (cookie) expect(response.headers.get('Vary')).toContain('Cookie');
  });

  it('makes static assets immutable while retaining core security headers', () => {
    const response = applySecurityHeaders(
      NextResponse.next(),
      '/images/logo.svg',
      'Mozilla',
      'storefront',
      false,
      undefined,
      new NextRequest('https://shop.example/images/logo.svg'),
      'shop.example'
    );
    expect(response.headers.get('Cache-Control')).toBe(
      'public, max-age=31536000, immutable'
    );
    expect(response.headers.get('Strict-Transport-Security')).toContain(
      'includeSubDomains'
    );
  });

  it('delegates checkout camera access but keeps other storefront pages disabled', () => {
    const checkout = applySecurityHeaders(
      NextResponse.next(),
      '/checkout',
      'Mozilla',
      'storefront',
      false
    );
    const product = applySecurityHeaders(
      NextResponse.next(),
      '/products/iphone',
      'Mozilla',
      'storefront',
      false
    );
    expect(checkout.headers.get('Permissions-Policy')).toContain(
      'checkout.creditdirect.ng'
    );
    expect(product.headers.get('Permissions-Policy')).toContain('camera=()');
  });

  it('preserves accepted nested-listing cache headers without downstream expansion', () => {
    const response = applySecurityHeaders(
      NextResponse.next(),
      '/smartphones/best-under/500000',
      'Mozilla',
      'storefront',
      false,
      undefined,
      new NextRequest('https://ogabassey.com/smartphones/best-under/500000'),
      'ogabassey.com'
    );

    expect(response.headers.get('Cache-Control')).toBe(
      's-maxage=300, stale-while-revalidate=86400'
    );
    expect(response.headers.get('Vercel-CDN-Cache-Control')).toBeNull();
    expect(response.headers.get('CDN-Cache-Control')).toBeNull();
  });

  it.each([
    ['RSC', { rsc: '1' }],
    ['router prefetch', { 'next-router-prefetch': '1' }],
    ['router state tree', { 'next-router-state-tree': 'tree' }],
    ['non-document destination', { 'sec-fetch-dest': 'empty' }],
  ])('keeps header-only %s requests out of normal public HTML caches', (_, headers) => {
    const response = applySecurityHeaders(
      NextResponse.next({
        headers: {
          'CDN-Cache-Control': 'max-age=3600',
          'Vercel-CDN-Cache-Control': 'max-age=300',
          'Vercel-Cache-Tag': 'storefront-publication:hostname:ogabassey.com',
        },
      }),
      '/products/iphone',
      'Mozilla',
      'storefront',
      false,
      undefined,
      new NextRequest('https://ogabassey.com/products/iphone', { headers }),
      'ogabassey.com'
    );

    expect(response.headers.get('Cache-Control')).toBe(
      'private, no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('Vercel-CDN-Cache-Control')).toBeNull();
    expect(response.headers.get('CDN-Cache-Control')).toBeNull();
    expect(response.headers.get('Vercel-Cache-Tag')).toBeNull();
  });

  it.each([
    ['RSC', { rsc: '1' }],
    ['router prefetch', { 'next-router-prefetch': '1' }],
    ['router state tree', { 'next-router-state-tree': 'tree' }],
    ['non-document destination', { 'sec-fetch-dest': 'empty' }],
  ])('removes all CDN cache headers from header-only %s nested-listing requests', (_, headers) => {
    const response = applySecurityHeaders(
      NextResponse.next({
        headers: {
          'CDN-Cache-Control': 'max-age=3600',
          'Vercel-CDN-Cache-Control': 'max-age=300',
          'Vercel-Cache-Tag': 'storefront-publication:hostname:ogabassey.com',
        },
      }),
      '/smartphones/best-under/500000',
      'Mozilla',
      'storefront',
      false,
      undefined,
      new NextRequest('https://ogabassey.com/smartphones/best-under/500000', {
        headers,
      }),
      'ogabassey.com'
    );

    expect(response.headers.get('Cache-Control')).toBe(
      'private, no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('Vercel-CDN-Cache-Control')).toBeNull();
    expect(response.headers.get('CDN-Cache-Control')).toBeNull();
    expect(response.headers.get('Vercel-Cache-Tag')).toBeNull();
  });
});

it('delegates only explicitly configured staging selfie camera origins on checkout', () => {
  const host = 'https://staging.d1l1k5yxed9cvn.amplifyapp.com';
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv(
    'OXYGEN_STAGING_HOSTED_HOSTS',
    'staging.d1l1k5yxed9cvn.amplifyapp.com'
  );
  vi.stubEnv(
    'OXYGEN_STAGING_SELFIE_HOSTS',
    'staging.d1l1k5yxed9cvn.amplifyapp.com'
  );
  try {
    const checkout = applySecurityHeaders(
      NextResponse.next(),
      '/checkout',
      'Mozilla',
      'storefront',
      false,
      undefined,
      new NextRequest(
        'https://shop.example.test/checkout?oxygenOrderId=6974e8cc-4e90-4ca9-b2cf-aa2abaf461df'
      ),
      undefined,
      true
    );
    const product = applySecurityHeaders(
      NextResponse.next(),
      '/products/checkout',
      'Mozilla',
      'storefront',
      false
    );
    expect(checkout.headers.get('Content-Security-Policy')).toContain(host);
    const policy = checkout.headers.get('Permissions-Policy') ?? '';
    expect(policy.split(', microphone=')[0]).toContain(host);
    expect(policy.split(', microphone=')[1]).not.toContain(host);
    expect(product.headers.get('Permissions-Policy')).toContain('camera=()');
    expect(product.headers.get('Content-Security-Policy')).not.toContain(host);
    const nested = applySecurityHeaders(
      NextResponse.next(),
      '/shop/other/checkout',
      'Mozilla',
      'storefront',
      false
    );
    expect(nested.headers.get('Content-Security-Policy')).not.toContain(host);
    const slugCheckout = applySecurityHeaders(
      NextResponse.next(),
      '/shop/checkout',
      'Mozilla',
      'storefront',
      false,
      undefined,
      new NextRequest(
        'https://example.test/shop/checkout?oxygenOrderId=6974e8cc-4e90-4ca9-b2cf-aa2abaf461df'
      ),
      undefined,
      true
    );
    expect(slugCheckout.headers.get('Content-Security-Policy')).toContain(host);
    const payment = applySecurityHeaders(
      NextResponse.next(),
      '/payments/oxygen/6974e8cc-4e90-4ca9-b2cf-aa2abaf461df',
      'Mozilla',
      'storefront',
      false
    );
    expect(payment.headers.get('Content-Security-Policy')).not.toContain(host);
    expect(payment.headers.get('Permissions-Policy')).not.toContain(host);
    expect(payment.headers.get('Permissions-Policy')).not.toContain(
      'creditdirect'
    );
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([
  '/checkout/bnpl',
  '/shop/checkout/bnpl',
  '/checkout/bnpl/',
])('delegates Credit Direct camera and microphone on the %s launcher without adding Oxygen origins', (pathname) => {
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('OXYGEN_STAGING_HOSTED_HOSTS', 'oxygen.example.com');
  vi.stubEnv('OXYGEN_STAGING_SELFIE_HOSTS', 'oxygen.example.com');
  try {
    const response = applySecurityHeaders(
      NextResponse.next(),
      pathname,
      'Mozilla',
      'storefront',
      false
    );
    const permissions = response.headers.get('Permissions-Policy') ?? '';
    expect(permissions).toContain(
      'camera=(self "https://checkout.creditdirect.ng"'
    );
    expect(permissions).toContain(
      'microphone=(self "https://checkout.creditdirect.ng"'
    );
    expect(permissions).not.toContain('oxygen.example.com');
    expect(response.headers.get('Content-Security-Policy')).not.toContain(
      'oxygen.example.com'
    );
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([
  '/products/bnpl',
  '/shop/checkout/bnpl/other',
  '/products/checkout/bnpl',
])('keeps camera and microphone disabled on unrelated path %s', (pathname) => {
  const response = applySecurityHeaders(
    NextResponse.next(),
    pathname,
    'Mozilla',
    'storefront',
    false
  );
  expect(response.headers.get('Permissions-Policy')).toContain(
    'camera=(), microphone=()'
  );
});

it('grants execution framing only to the private builder response among admin pages', () => {
  const uninstall = installExperienceExecutionOrigin(
    'https://execution.example.net'
  );
  try {
    for (const pathname of ['/builder/experience/preview', '/dashboard']) {
      const response = applySecurityHeaders(
        NextResponse.next(),
        pathname,
        'Mozilla',
        'admin',
        false,
        'nonce'
      );
      const policy = response.headers.get('content-security-policy') ?? '';
      expect(policy.includes('https://execution.example.net')).toBe(
        pathname === '/builder/experience/preview'
      );
    }
  } finally {
    uninstall();
  }
});

it('exempts /api/search/autocomplete from the generic /api no-cache override while keeping other /api routes uncached', () => {
  const autocomplete = applySecurityHeaders(
    NextResponse.next(),
    '/api/search/autocomplete',
    'Mozilla',
    'storefront',
    false
  );
  const otherApi = applySecurityHeaders(
    NextResponse.next(),
    '/api/orders',
    'Mozilla',
    'storefront',
    false
  );

  expect(autocomplete.headers.get('Cache-Control')).toBeNull();
  expect(otherApi.headers.get('Cache-Control')).toBe(
    'no-cache, must-revalidate, max-age=0'
  );
});

describe('metadata-blocking bot vs human CDN-Cache-Control isolation', () => {
  const CHROME_UA =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
  const SAFARI_UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

  it.each([
    [
      'Chrome home',
      '/',
      CHROME_UA,
      'max-age=3600, stale-while-revalidate=86400, stale-if-error=86400',
      'max-age=3600, stale-while-revalidate=86400',
    ],
    [
      'Safari category',
      '/smartphones',
      SAFARI_UA,
      'max-age=3600, stale-while-revalidate=86400, stale-if-error=86400',
      'max-age=3600, stale-while-revalidate=86400',
    ],
    [
      'Chrome PDP',
      '/smartphones/samsung-galaxy-z-fold-4',
      CHROME_UA,
      'max-age=300, stale-while-revalidate=86400, stale-if-error=86400',
      'max-age=300, stale-while-revalidate=86400',
    ],
    [
      'Safari blog post',
      '/blog/the-ultimate-checklist-for-buying-a-used-iphone-in-2025',
      SAFARI_UA,
      'max-age=3600, stale-while-revalidate=86400, stale-if-error=86400',
      'max-age=3600, stale-while-revalidate=86400',
    ],
  ])('keeps human %s bfcache-safe with CDN-Cache-Control', (_label, pathname, userAgent, expectedCdnCacheControl, expectedVercelCdnCacheControl) => {
    const response = applySecurityHeaders(
      NextResponse.next(),
      pathname,
      userAgent,
      'storefront',
      false,
      undefined,
      new NextRequest(`https://ogabassey.com${pathname}`, {
        headers: { 'user-agent': userAgent },
      }),
      'ogabassey.com'
    );

    expect(response.headers.get('Cache-Control')).toBe(
      'public, max-age=0, must-revalidate'
    );
    expect(response.headers.get('Cache-Control')).not.toContain('no-store');
    expect(response.headers.get('CDN-Cache-Control')).toBe(
      expectedCdnCacheControl
    );
    expect(response.headers.get('Vercel-CDN-Cache-Control')).toBe(
      expectedVercelCdnCacheControl
    );
    expect(response.headers.get('Vercel-Cache-Tag')).toBe('ph:ogabassey.com');
  });

  it.each([
    ['Googlebot on home', '/', 'Googlebot/2.1'],
    [
      'Googlebot Mozilla on category',
      '/smartphones',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    ],
    [
      'SemrushBot on PDP',
      '/smartphones/samsung-galaxy-z-fold-4',
      'Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)',
    ],
    ['GPTBot on blog', '/blog', 'GPTBot/1.1 (+https://openai.com/gptbot)'],
    ['Twitterbot on PDP', '/smartphones/iphone-15', 'Twitterbot/1.0'],
    [
      'Chrome-Lighthouse on home',
      '/',
      'Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse',
    ],
    [
      'SemrushBot on nested compare listing',
      '/smartphones/compare/iphone-15-vs-samsung-s24',
      'Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)',
    ],
  ])('prevents %s from emitting a cacheable CDN-Cache-Control header', (_label, pathname, userAgent) => {
    const response = applySecurityHeaders(
      NextResponse.next({
        headers: {
          'CDN-Cache-Control': 'max-age=3600',
          'Vercel-CDN-Cache-Control': 'max-age=3600',
          'Vercel-Cache-Tag': 'stale-tag',
        },
      }),
      pathname,
      userAgent,
      'storefront',
      false,
      undefined,
      new NextRequest(`https://ogabassey.com${pathname}`, {
        headers: { 'user-agent': userAgent },
      }),
      'ogabassey.com'
    );

    expect(response.headers.get('CDN-Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('CDN-Cache-Control')).not.toContain('max-age');
    expect(response.headers.get('Vercel-CDN-Cache-Control')).toBeNull();
    expect(response.headers.get('Vercel-Cache-Tag')).toBeNull();
    expect(response.headers.get('Cache-Control')).toBe(
      'private, no-store, max-age=0, must-revalidate'
    );
  });

  it('reads user-agent from request headers when the explicit userAgent argument is empty', () => {
    const response = applySecurityHeaders(
      NextResponse.next(),
      '/',
      '',
      'storefront',
      false,
      undefined,
      new NextRequest('https://ogabassey.com/', {
        headers: { 'user-agent': 'Googlebot/2.1' },
      }),
      'ogabassey.com'
    );

    expect(response.headers.get('CDN-Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('Vercel-CDN-Cache-Control')).toBeNull();
    expect(response.headers.get('Vercel-Cache-Tag')).toBeNull();
  });
});
