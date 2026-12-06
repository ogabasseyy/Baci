import { NextRequest, NextResponse } from 'next/server';
import { describe, expect, it } from 'vitest';
import { applyResponseCacheHeaders } from './storefront-cache-headers';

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

describe('Ogabassey utility document cache (/swap, /repairs)', () => {
  it.each([
    '/swap',
    '/repairs',
  ])('caches anonymous human document HTML for %s with publication tag', (path) => {
    const headers = getCacheHeaders(`https://ogabassey.com${path}`, {
      'sec-fetch-dest': 'document',
    });

    expect(headers.get('Cache-Control')).toBe(
      'public, max-age=0, must-revalidate'
    );
    expect(headers.get('CDN-Cache-Control')).toBe(
      'max-age=300, stale-while-revalidate=86400, stale-if-error=86400'
    );
    expect(headers.get('Vercel-CDN-Cache-Control')).toBe(
      'max-age=300, stale-while-revalidate=86400'
    );
    expect(headers.get('Vercel-Cache-Tag')).toBe('ph:ogabassey.com');
    expect(headers.get('Vary')).toBeNull();
  });

  it.each([
    ['authorization', { authorization: 'Bearer test-session' }],
    ['Supabase session', { cookie: 'sb-example-auth-token.0=test-session' }],
    ['native session', { 'x-supabase-auth-token': 'test-session' }],
  ] satisfies [
    string,
    Record<string, string>,
  ][])('bypasses shared cache and varies on Cookie for %s', (_, authHeaders) => {
    for (const path of ['/swap', '/repairs']) {
      const result = getCacheHeaders(`https://ogabassey.com${path}`, {
        'sec-fetch-dest': 'document',
        ...authHeaders,
      });
      expect(result.get('Cache-Control')).toBe(
        'private, no-store, max-age=0, must-revalidate'
      );
      expect(result.get('CDN-Cache-Control')).toBeNull();
      expect(result.get('Vercel-CDN-Cache-Control')).toBeNull();
      expect(result.get('Vercel-Cache-Tag')).toBeNull();
      expect(result.get('Vary')).toContain('Cookie');
    }
  });

  it.each([
    ['draft mode', { cookie: '__prerender_bypass=example' }],
    ['preview data', { cookie: '__next_preview_data=example' }],
    ['RSC', { rsc: '1' }],
    ['router state', { 'next-router-state-tree': 'test' }],
    ['router URL', { 'next-url': '/swap' }],
    ['router prefetch', { 'next-router-prefetch': '1' }],
    ['segment prefetch', { 'next-router-segment-prefetch': '/example' }],
    ['router content type', { accept: 'text/x-component' }],
    ['stripped router headers', { 'sec-fetch-dest': 'empty' }],
    ['metadata-blocking bot', { 'user-agent': 'Googlebot/2.1' }],
  ] satisfies [
    string,
    Record<string, string>,
  ][])('keeps %s outside the shared cache', (_, extraHeaders) => {
    for (const path of ['/swap', '/repairs']) {
      const result = getCacheHeaders(`https://ogabassey.com${path}`, {
        'sec-fetch-dest': 'document',
        ...extraHeaders,
      });
      expect(result.get('Cache-Control')).toContain('private, no-store');
      expect(result.get('Vercel-CDN-Cache-Control')).toBeNull();
      expect(result.get('Vercel-Cache-Tag')).toBeNull();
      expect([null, 'private, no-store']).toContain(
        result.get('CDN-Cache-Control')
      );
    }
  });

  it('requires an explicit document destination even when Accept: text/html is sent', () => {
    for (const path of ['/swap', '/repairs']) {
      const result = getCacheHeaders(`https://ogabassey.com${path}`, {
        accept: 'text/html',
      });
      expect(result.get('Cache-Control')).toContain('private, no-store');
      expect(result.get('CDN-Cache-Control')).toBeNull();
      expect(result.get('Vercel-CDN-Cache-Control')).toBeNull();
      expect(result.get('Vercel-Cache-Tag')).toBeNull();
    }
  });

  it('leaves a utility response that sets a cookie private', () => {
    const response = NextResponse.next();
    response.cookies.set('session-hint', 'example');
    applyResponseCacheHeaders({
      hostname: 'ogabassey.com',
      pathname: '/swap',
      request: new NextRequest('https://ogabassey.com/swap', {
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
    expect(response.headers.get('Vercel-Cache-Tag')).toBeNull();
  });

  it.each([
    'https://ogabassey.com/swap?device=iphone',
    'https://ogabassey.com/repairs?brand=apple',
    'https://ogabassey.com/repairs/iphone-15',
    'https://ogabassey.com/swap/extra',
    'https://ogabassey.com/swap/',
    'https://www.ogabassey.com/swap',
    'https://www.ogabassey.com/repairs',
    'https://other.example/swap',
    'https://other.example/repairs',
  ])('keeps %s outside the shared cache (query/subpath/tenant isolation)', (url) => {
    const result = getCacheHeaders(url, { 'sec-fetch-dest': 'document' });
    expect(result.get('Cache-Control')).toContain('private, no-store');
    expect(result.get('CDN-Cache-Control')).toBeNull();
    expect(result.get('Vercel-CDN-Cache-Control')).toBeNull();
    expect(result.get('Vercel-Cache-Tag')).toBeNull();
  });
});
