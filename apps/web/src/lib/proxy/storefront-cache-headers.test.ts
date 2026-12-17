import { NextRequest, NextResponse } from 'next/server';
import { describe, expect, it } from 'vitest';
import { IMEI_SERVICE_LINKS } from '@/config/imei-service-links';
import { applySecurityHeaders } from './response-headers';
import { applyResponseCacheHeaders } from './storefront-cache-headers';

describe('applyResponseCacheHeaders', () => {
  const pair = '/smartphones/compare/iphone-15-pro-vs-iphone-15-pro-max';
  function compareHeaders(
    path: string,
    headers: Record<string, string> = {},
    hostname = 'ogabassey.com'
  ) {
    return applyResponseCacheHeaders({
      response: NextResponse.next(),
      pathname: path.split('?')[0],
      userAgent: 'Mozilla/5.0',
      routeType: 'storefront',
      hostname,
      request: new NextRequest(`https://${hostname}${path}`, { headers }),
    }).headers;
  }

  it('sets split one-hour TTLs only for known comparison documents', () => {
    const headers = compareHeaders(pair);
    expect(headers.get('CDN-Cache-Control')).toMatch(/^max-age=3600,/);
    expect(headers.get('Vercel-CDN-Cache-Control')).toMatch(/^max-age=3600,/);
    expect(headers.get('Vercel-Cache-Tag')).toBe('ph:ogabassey.com');
    expect(headers.get('Cache-Control')).toBe(
      'public, max-age=0, must-revalidate'
    );
    expect(
      compareHeaders(pair, {}, 'elsewhere.example').get('CDN-Cache-Control')
    ).toBeNull();
    expect(
      compareHeaders('/smartphones/compare/new-vs-pair').get('Cache-Control')
    ).toContain('s-maxage=300');
  });

  it.each([
    { rsc: '1' },
    { 'next-router-segment-prefetch': '/_full' },
    { accept: 'text/x-component' },
    { cookie: '__prerender_bypass=preview' },
    { authorization: 'Bearer test' },
    { 'next-url': '/cart' },
  ] as Record<
    string,
    string
  >[])('never caches private or router comparisons %o', (headers) => {
    const result = compareHeaders(pair, headers);
    expect(result.get('Cache-Control')).toContain('no-store');
    expect(result.get('CDN-Cache-Control')).toBeNull();
    expect(result.get('Vercel-CDN-Cache-Control')).toBeNull();
  });

  it('suppresses CDN caching for metadata-blocking bots on storefront routes', () => {
    const response = applyResponseCacheHeaders({
      response: NextResponse.next(),
      pathname: '/',
      userAgent: 'Googlebot/2.1',
      routeType: 'storefront',
      request: new NextRequest('https://ogabassey.com/'),
      hostname: 'ogabassey.com',
    });

    expect(response.headers.get('CDN-Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('Vercel-CDN-Cache-Control')).toBeNull();
    expect(response.headers.get('Vercel-Cache-Tag')).toBeNull();
    expect(response.headers.get('Cache-Control')).toBe(
      'private, no-store, max-age=0, must-revalidate'
    );
  });

  it('preserves layered bfcache-safe CDN caching for human browsers', () => {
    const chromeUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
    const response = applyResponseCacheHeaders({
      response: NextResponse.next(),
      pathname: '/',
      userAgent: chromeUa,
      routeType: 'storefront',
      request: new NextRequest('https://ogabassey.com/', {
        headers: { 'user-agent': chromeUa },
      }),
      hostname: 'ogabassey.com',
    });

    expect(response.headers.get('Cache-Control')).toBe(
      'public, max-age=0, must-revalidate'
    );
    expect(response.headers.get('CDN-Cache-Control')).toBe(
      'max-age=3600, stale-while-revalidate=86400, stale-if-error=86400'
    );
    expect(response.headers.get('Vercel-CDN-Cache-Control')).toBe(
      'max-age=3600, stale-while-revalidate=86400'
    );
    expect(response.headers.get('Vercel-Cache-Tag')).toBe('ph:ogabassey.com');
  });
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
      'max-age=1800, stale-while-revalidate=86400, stale-if-error=86400',
      'max-age=1800, stale-while-revalidate=86400',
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

describe('Ogabassey IMEI document cache', () => {
  function getCacheHeaders(url: string, headers: HeadersInit = {}) {
    const request = new NextRequest(url, { headers });
    return applyResponseCacheHeaders({
      hostname: request.nextUrl.hostname,
      pathname: request.nextUrl.pathname,
      request,
      response: NextResponse.next(),
      routeType: 'storefront',
      userAgent: '',
    }).headers;
  }

  it.each([
    '/imei-check',
    ...Object.keys(IMEI_SERVICE_LINKS).map((slug) => `/imei-check/${slug}`),
  ])('caches anonymous HTML only at Cloudflare for %s', (path) => {
    const headers = getCacheHeaders(`https://ogabassey.com${path}`, {
      'sec-fetch-dest': 'document',
    });
    expect(headers.get('Cache-Control')).toBe(
      'public, max-age=0, must-revalidate'
    );
    expect(headers.get('CDN-Cache-Control')).toBe(
      'max-age=270, stale-while-revalidate=30'
    );
    expect(headers.get('Vercel-CDN-Cache-Control')).toBe('private, no-store');
    expect(headers.get('Vercel-Cache-Tag')).toBeNull();
  });

  it.each([
    ['authorization', { authorization: 'Bearer test-session' }],
    ['Supabase session', { cookie: 'sb-example-auth-token.0=test-session' }],
    ['native session', { 'x-supabase-auth-token': 'test-session' }],
    ['draft mode', { cookie: '__prerender_bypass=example' }],
    ['preview data', { cookie: '__next_preview_data=example' }],
    ['RSC', { rsc: '1' }],
    ['router state', { 'next-router-state-tree': 'test' }],
    ['router URL', { 'next-url': '/imei-check' }],
    ['router prefetch', { 'next-router-prefetch': '1' }],
    ['segment prefetch', { 'next-router-segment-prefetch': '/example' }],
    ['router content type', { accept: 'text/x-component' }],
    ['stripped router headers', { 'sec-fetch-dest': 'empty' }],
    ['metadata-blocking bot', { 'user-agent': 'Googlebot/2.1' }],
  ] satisfies [
    string,
    Record<string, string>,
  ][])('keeps %s outside the shared cache', (_, headers) => {
    const result = getCacheHeaders('https://ogabassey.com/imei-check', {
      'sec-fetch-dest': 'document',
      ...headers,
    });
    expect(result.get('Cache-Control')).toContain('private, no-store');
    expect(result.get('Vercel-CDN-Cache-Control')).toBeNull();
    expect([null, 'private, no-store']).toContain(
      result.get('CDN-Cache-Control')
    );
  });

  it('requires an explicit document destination when Proxy has stripped router headers', () => {
    const result = getCacheHeaders('https://ogabassey.com/imei-check', {
      accept: '*/*',
    });
    expect(result.get('Cache-Control')).toContain('private, no-store');
    expect(result.get('Vercel-CDN-Cache-Control')).toBeNull();
    expect(result.get('CDN-Cache-Control')).toBeNull();
  });

  it('leaves an IMEI response that sets a cookie private', () => {
    const response = NextResponse.next();
    response.cookies.set('session-hint', 'example');
    applyResponseCacheHeaders({
      hostname: 'ogabassey.com',
      pathname: '/imei-check',
      request: new NextRequest('https://ogabassey.com/imei-check', {
        headers: { 'sec-fetch-dest': 'document' },
      }),
      response,
      routeType: 'storefront',
      userAgent: '',
    });
    expect(response.headers.get('Cache-Control')).toContain(
      'private, no-store'
    );
    expect(response.headers.get('CDN-Cache-Control')).toBeNull();
  });

  it.each([
    'https://ogabassey.com/imei-check?redirect=%2Faccount',
    'https://ogabassey.com/imei-check/unknown',
    'https://ogabassey.com/imei-check/',
    'https://ogabassey.com/imei-check/phone-model/extra',
    'https://www.ogabassey.com/imei-check',
    'https://other.example/imei-check/phone-model',
  ])('keeps %s outside the shared cache', (url) => {
    const result = getCacheHeaders(url, { 'sec-fetch-dest': 'document' });
    expect(result.get('Cache-Control')).toContain('private, no-store');
    expect(result.get('CDN-Cache-Control')).toBeNull();
  });
});
