import { NextRequest, NextResponse } from 'next/server';
import { describe, expect, it } from 'vitest';
import { applySecurityHeaders } from './response-headers';
import { applyResponseCacheHeaders } from './storefront-cache-headers';

describe('applyResponseCacheHeaders', () => {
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
