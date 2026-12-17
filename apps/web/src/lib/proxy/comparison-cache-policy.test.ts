import { NextRequest, NextResponse } from 'next/server';
import { describe, expect, it } from 'vitest';
import { getComparisonCachePolicy } from './comparison-cache-policy';
import { applyResponseCacheHeaders } from './storefront-cache-headers';

describe('comparison cache policy', () => {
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

  it('keeps responses with Set-Cookie private even on a listed path', () => {
    const response = NextResponse.next();
    response.cookies.set('session', 'test');
    expect(
      getComparisonCachePolicy({
        pathname: pair,
        hostname: 'ogabassey.com',
        request: new NextRequest(`https://ogabassey.com${pair}`),
        response,
        routeType: 'storefront',
      })
    ).toBe('private');
  });
});
