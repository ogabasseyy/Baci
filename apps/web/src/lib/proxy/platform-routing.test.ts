import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as normalization from './path-normalization';
import {
  isPlatformSpecialRoutingEligible,
  runPlatformCanonicalRoutingStage,
  runPlatformRoutingStage,
} from './platform-routing';

describe('platform routing stages', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('skips normalization work for canonical lowercase ASCII paths', () => {
    const cacheSafe = vi.spyOn(
      normalization,
      'normalizeCacheSafeStorefrontPathname'
    );
    const lowercase = vi.spyOn(normalization, 'lowercaseStorefrontPathname');
    expect(
      runPlatformCanonicalRoutingStage(
        new NextRequest('https://usebaci.com/products/iphone-15'),
        '/products/iphone-15',
        'usebaci.com'
      )
    ).toBeNull();
    expect(cacheSafe).not.toHaveBeenCalled();
    expect(lowercase).not.toHaveBeenCalled();
  });

  it.each([
    ['/phones/É', '/phones/%C3%A9'],
    ['/Phones/%2Fsafe?ref=email', '/phones/%2Fsafe?ref=email'],
    ['/phones/%E2%80%9Cpro%E2%80%9D', '/phones/pro'],
    ['/phones/%zz', null],
  ])('preserves canonicalization of %s', (input, expected) => {
    const response = runPlatformCanonicalRoutingStage(
      new NextRequest(`https://usebaci.com${input}`),
      input.split('?')[0],
      'usebaci.com'
    );
    expect(response?.headers.get('location') ?? null).toBe(
      expected === null ? null : `https://usebaci.com${expected}`
    );
    if (response) expect(response.status).toBe(308);
  });

  it('preserves well-known paths and marks them as special routing', async () => {
    const request = new NextRequest(
      'https://usebaci.com/.well-known/apple-app-site-association'
    );
    expect(
      isPlatformSpecialRoutingEligible(
        '/.well-known/apple-app-site-association',
        'usebaci.com'
      )
    ).toBe(true);
    expect(
      (
        await runPlatformRoutingStage(
          request,
          '/.well-known/apple-app-site-association',
          'usebaci.com',
          'Mozilla'
        )
      )?.headers.get('x-middleware-next')
    ).toBe('1');
  });

  it('canonicalizes mixed-case storefront documents but not API route case', () => {
    expect(
      runPlatformCanonicalRoutingStage(
        new NextRequest('https://usebaci.com/Phones/Iphone'),
        '/Phones/Iphone',
        'usebaci.com'
      )?.headers.get('location')
    ).toBe('https://usebaci.com/phones/iphone');
    expect(
      runPlatformCanonicalRoutingStage(
        new NextRequest('https://usebaci.com/API/Orders'),
        '/API/Orders',
        'usebaci.com'
      )
    ).toBeNull();
  });

  it('negotiates Accept: text/markdown on platform hosts and 404s unknown platform paths', async () => {
    const homeRequest = new NextRequest('https://usebaci.com/', {
      headers: { accept: 'text/markdown' },
    });
    expect(
      isPlatformSpecialRoutingEligible('/', 'usebaci.com', homeRequest)
    ).toBe(true);
    const homeResponse = await runPlatformRoutingStage(
      homeRequest,
      '/',
      'usebaci.com',
      'is-agentic/1.0'
    );
    expect(homeResponse?.headers.get('x-middleware-rewrite')).toBe(
      'https://usebaci.com/index.html.md'
    );
    expect(homeResponse?.headers.get('Vary')).toContain('Accept');
    expect(homeResponse?.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(homeResponse?.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    expect(homeResponse?.headers.get('Content-Security-Policy')).toContain(
      "default-src 'self'"
    );
    expect(homeResponse?.headers.get('Cache-Control')).toBeNull();

    const directFeaturesMdResponse = await runPlatformRoutingStage(
      new NextRequest('https://usebaci.com/features.md'),
      '/features.md',
      'usebaci.com',
      'is-agentic/1.0'
    );
    expect(directFeaturesMdResponse?.headers.get('x-middleware-next')).toBe(
      '1'
    );
    expect(directFeaturesMdResponse?.headers.get('Vary')).toContain('Accept');
    expect(
      directFeaturesMdResponse?.headers.get('X-Content-Type-Options')
    ).toBe('nosniff');
    expect(
      directFeaturesMdResponse?.headers.get('Content-Security-Policy')
    ).toContain("default-src 'self'");

    const storefrontRequest = new NextRequest('https://usebaci.com/acme/faq', {
      headers: { accept: 'text/markdown' },
    });
    const storefrontResponse = await runPlatformRoutingStage(
      storefrontRequest,
      '/acme/faq',
      'usebaci.com',
      'is-agentic/1.0'
    );
    expect(storefrontResponse?.headers.get('x-middleware-rewrite')).toBe(
      'https://usebaci.com/api/llm/acme/faq'
    );
    expect(storefrontResponse?.headers.get('Vary')).toContain('Accept');
    expect(storefrontResponse?.headers.get('X-Content-Type-Options')).toBe(
      'nosniff'
    );
    expect(
      storefrontResponse?.headers.get('Content-Security-Policy')
    ).toContain("default-src 'self'");

    const unsupportedStorefrontRoute = await runPlatformRoutingStage(
      new NextRequest('https://usebaci.com/acme/returns', {
        headers: { accept: 'text/markdown' },
      }),
      '/acme/returns',
      'usebaci.com',
      'is-agentic/1.0'
    );
    expect(unsupportedStorefrontRoute).toBeNull();

    for (const url of [
      'https://usebaci.com/acme/phones.md?page=2',
      'https://usebaci.com/acme/cart.md',
      'https://usebaci.com/blog/best-phones.md',
      'https://usebaci.com/about.md',
      'https://usebaci.com/www/faq.md',
      'https://usebaci.com/invalid_slug/faq.md',
    ]) {
      const req = new NextRequest(url);
      const res = await runPlatformRoutingStage(
        req,
        req.nextUrl.pathname,
        'usebaci.com',
        'is-agentic/1.0'
      );
      expect(res?.status).toBe(404);
      expect(res?.headers.get('x-middleware-rewrite')).toBeNull();
      expect(res?.headers.get('Cache-Control')).toBe('no-store');
      expect(res?.headers.get('Vary')).toContain('Accept');
    }

    for (const platformHtmlPath of [
      '/about',
      '/blog/launch-announcement',
      '/for/electronics',
      '/products/iphone-15',
    ]) {
      const platformHtmlResponse = await runPlatformRoutingStage(
        new NextRequest(`https://usebaci.com${platformHtmlPath}`, {
          headers: { accept: 'text/markdown' },
        }),
        platformHtmlPath,
        'usebaci.com',
        'is-agentic/1.0'
      );
      expect(platformHtmlResponse).toBeNull();
    }

    const missingPlatformRequest = new NextRequest(
      'https://usebaci.com/__nonexistent__/path',
      {
        headers: { accept: 'text/markdown' },
      }
    );
    const missingResponse = await runPlatformRoutingStage(
      missingPlatformRequest,
      '/__nonexistent__/path',
      'usebaci.com',
      'is-agentic/1.0'
    );
    expect(missingResponse?.status).toBe(404);
    expect(missingResponse?.headers.get('Content-Type')).toBe(
      'text/markdown; charset=utf-8'
    );
    expect(missingResponse?.headers.get('Cache-Control')).toBe('no-store');
    expect(missingResponse?.headers.get('Vary')).toContain('Accept');
    expect(missingResponse?.headers.get('X-Content-Type-Options')).toBe(
      'nosniff'
    );
    expect(missingResponse?.headers.get('Content-Security-Policy')).toContain(
      "default-src 'self'"
    );
  });
});
