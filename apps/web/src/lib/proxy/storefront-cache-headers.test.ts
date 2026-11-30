import { NextRequest, NextResponse } from 'next/server';
import { describe, expect, it } from 'vitest';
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
