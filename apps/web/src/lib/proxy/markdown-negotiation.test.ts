import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import {
  acceptsMarkdown,
  buildNegotiatedMarkdownNotFoundResponse,
  isMarkdownNegotiableRequest,
  isStorefrontMarkdownNegotiablePath,
  resolvePlatformMarkdownPath,
  STOREFRONT_HTML_ONLY_BLOG_SUBROUTES,
  STOREFRONT_HTML_ONLY_CATEGORY_SUBROUTES,
  STOREFRONT_HTML_ONLY_ROOT_SEGMENTS,
  STOREFRONT_STATIC_MARKDOWN_SEGMENTS,
} from './markdown-negotiation';

describe('markdown content negotiation', () => {
  it('detects explicit text/markdown preference with RFC 9110 q-values', () => {
    expect(acceptsMarkdown('text/markdown')).toBe(true);
    expect(acceptsMarkdown('text/markdown, text/html;q=0.9')).toBe(true);
    expect(acceptsMarkdown('text/html, text/markdown')).toBe(true);
    expect(acceptsMarkdown('text/markdown;q=0.8, text/html;q=0.8')).toBe(true);
    expect(acceptsMarkdown('text/html, text/markdown;q=0.5')).toBe(false);
    expect(acceptsMarkdown('text/*;q=1, text/markdown;q=0.5')).toBe(false);
    expect(acceptsMarkdown('*/*;q=1, text/markdown;q=0.5')).toBe(false);
    expect(
      acceptsMarkdown('text/html;q=0, text/*;q=1, text/markdown;q=0.5')
    ).toBe(true);
    expect(acceptsMarkdown('text/markdown;q=0.8, text/*;q=0.8')).toBe(true);
    expect(acceptsMarkdown('text/markdown;q=0')).toBe(false);
    expect(acceptsMarkdown('text/html,application/xhtml+xml,*/*;q=0.8')).toBe(
      false
    );
    expect(acceptsMarkdown(null)).toBe(false);
  });

  it('allows GET and HEAD HTML routes while skipping API, RSC, static, and machine routes', () => {
    const markdownReq = (path: string, init?: RequestInit) =>
      new NextRequest(`https://ogabassey.com${path}`, {
        headers: { accept: 'text/markdown', ...(init?.headers ?? {}) },
        method: init?.method ?? 'GET',
      });

    expect(isMarkdownNegotiableRequest(markdownReq('/'), '/')).toBe(true);
    expect(isMarkdownNegotiableRequest(markdownReq('/about'), '/about')).toBe(
      true
    );
    expect(
      isMarkdownNegotiableRequest(
        markdownReq('/smartphones/iphone-16', { method: 'HEAD' }),
        '/smartphones/iphone-16'
      )
    ).toBe(true);
    expect(
      isMarkdownNegotiableRequest(
        markdownReq('/about', { method: 'POST' }),
        '/about'
      )
    ).toBe(false);
    expect(
      isMarkdownNegotiableRequest(
        markdownReq('/about', { headers: { rsc: '1' } }),
        '/about'
      )
    ).toBe(false);
    expect(
      isMarkdownNegotiableRequest(
        markdownReq('/api/storefront/ogabassey/products'),
        '/api/storefront/ogabassey/products'
      )
    ).toBe(false);
    expect(
      isMarkdownNegotiableRequest(
        markdownReq('/.well-known/mcp.json'),
        '/.well-known/mcp.json'
      )
    ).toBe(false);
    expect(
      isMarkdownNegotiableRequest(markdownReq('/llms.txt'), '/llms.txt')
    ).toBe(false);
    expect(
      isMarkdownNegotiableRequest(markdownReq('/about.md'), '/about.md')
    ).toBe(false);
    expect(
      isMarkdownNegotiableRequest(markdownReq('/onboarding'), '/onboarding')
    ).toBe(true);
    expect(
      isMarkdownNegotiableRequest(markdownReq('/dashboard'), '/dashboard')
    ).toBe(false);
  });

  it('maps platform routes to their markdown mirrors and returns null for unknown routes', () => {
    expect(resolvePlatformMarkdownPath('/')).toBe('/index.html.md');
    expect(resolvePlatformMarkdownPath('/features')).toBe('/features.md');
    expect(resolvePlatformMarkdownPath('/pricing')).toBe('/pricing.md');
    expect(resolvePlatformMarkdownPath('/onboarding')).toBe('/onboarding.md');
    expect(resolvePlatformMarkdownPath('/nonexistent-xyz')).toBeNull();
  });

  it('negotiates only storefront paths supported by /api/llm/[...segments] and leaves policy/utility HTML routes intact', () => {
    expect(isStorefrontMarkdownNegotiablePath('/')).toBe(true);
    expect(isStorefrontMarkdownNegotiablePath('/about')).toBe(true);
    expect(isStorefrontMarkdownNegotiablePath('/contact')).toBe(true);
    expect(isStorefrontMarkdownNegotiablePath('/faq')).toBe(true);
    expect(isStorefrontMarkdownNegotiablePath('/blog')).toBe(true);
    expect(isStorefrontMarkdownNegotiablePath('/blog/best-phones')).toBe(true);
    expect(isStorefrontMarkdownNegotiablePath('/smartphones')).toBe(true);
    expect(isStorefrontMarkdownNegotiablePath('/smartphones/iphone-16')).toBe(
      true
    );
    expect(isStorefrontMarkdownNegotiablePath('/products/iphone-16')).toBe(
      true
    );
    expect(isStorefrontMarkdownNegotiablePath('/nonexistent-audit-path')).toBe(
      true
    );
    expect(
      isStorefrontMarkdownNegotiablePath(
        '/smartphones',
        new URLSearchParams('')
      )
    ).toBe(true);
    expect(
      isStorefrontMarkdownNegotiablePath(
        '/smartphones',
        new URLSearchParams('page=2')
      )
    ).toBe(false);
    expect(
      isStorefrontMarkdownNegotiablePath(
        '/smartphones',
        new URLSearchParams('graphics=rtx-4070')
      )
    ).toBe(false);
    expect(isStorefrontMarkdownNegotiablePath('/index.html.md')).toBe(true);
    expect(isStorefrontMarkdownNegotiablePath('/about.md')).toBe(true);
    expect(
      isStorefrontMarkdownNegotiablePath(
        '/phones.md',
        new URLSearchParams('page=2')
      )
    ).toBe(false);
    expect(isStorefrontMarkdownNegotiablePath('/cart.md')).toBe(false);
    expect(isStorefrontMarkdownNegotiablePath('/.md')).toBe(false);
    expect(
      isStorefrontMarkdownNegotiablePath('/smartphones/brands/apple.md')
    ).toBe(false);

    // Valid HTML routes without /api/llm markdown handlers stay on HTML instead
    // of falsely returning 404.
    for (const htmlOnlyPath of [
      '/returns',
      '/shipping',
      '/warranty',
      '/terms',
      '/terms-of-service',
      '/terms-and-conditions',
      '/privacy',
      '/privacy-policy',
      '/pages/about',
      '/products',
      '/search',
      '/cart',
      '/checkout',
      '/checkout/bnpl',
      '/account',
      '/account/orders',
      '/wallet',
      '/swap',
      '/repairs',
      '/repairs/iphone-15',
      '/imei-check',
      '/compare',
      '/smartphones/compare',
      '/smartphones/catalog/pages',
      '/smartphones/catalog/pages.md',
      '/smartphones/brands/apple',
      '/gaming-laptops/graphics/rtx-4070',
      '/blog/category/guides',
      '/about/subpage',
      '/contact/support',
      '/faq/shipping',
    ]) {
      expect(isStorefrontMarkdownNegotiablePath(htmlOnlyPath)).toBe(false);
    }
  });

  it('builds a true HTTP 404 markdown response with Vary: Accept', async () => {
    const getResponse = buildNegotiatedMarkdownNotFoundResponse(
      new NextRequest('https://usebaci.com/nonexistent-xyz', {
        headers: { accept: 'text/markdown' },
      })
    );
    expect(getResponse.status).toBe(404);
    expect(getResponse.headers.get('Content-Type')).toBe(
      'text/markdown; charset=utf-8'
    );
    expect(getResponse.headers.get('Cache-Control')).toBe('no-store');
    expect(getResponse.headers.get('Vary')).toBe('Accept');
    expect(getResponse.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(getResponse.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(getResponse.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    expect(getResponse.headers.get('Content-Security-Policy')).toContain(
      "default-src 'self'"
    );
    await expect(getResponse.text()).resolves.toContain('# Not Found');

    const headResponse = buildNegotiatedMarkdownNotFoundResponse(
      new NextRequest('https://usebaci.com/nonexistent-xyz', {
        method: 'HEAD',
        headers: { accept: 'text/markdown' },
      })
    );
    expect(headResponse.status).toBe(404);
    expect(headResponse.headers.get('Vary')).toBe('Accept');
    await expect(headResponse.text()).resolves.toBe('');
  });

  it('keeps a product named catalog negotiable below a category', () => {
    expect(isStorefrontMarkdownNegotiablePath('/smartphones/catalog')).toBe(
      true
    );
    expect(isStorefrontMarkdownNegotiablePath('/smartphones/catalog.md')).toBe(
      true
    );
  });

  it('exhaustively classifies every static route folder under apps/web/src/app/(storefront)/[slug]', () => {
    const storefrontRoot = join(
      dirname(fileURLToPath(import.meta.url)),
      '../../app/(storefront)/[slug]'
    );
    const staticFirstSegments = new Set<string>();
    const staticBlogSubroutes = new Set<string>();
    const staticCategorySubroutes = new Set<string>();

    function collectRoutes(dir: string, urlSegments: string[]) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const name = entry.name;
        const nextDir = join(dir, name);
        if (name.startsWith('(') && name.endsWith(')')) {
          collectRoutes(nextDir, urlSegments);
          continue;
        }
        const nextSegments = [...urlSegments, name];
        if (nextSegments.length === 1 && !name.startsWith('[')) {
          staticFirstSegments.add(name.toLowerCase());
        } else if (
          nextSegments.length === 2 &&
          nextSegments[0] === 'blog' &&
          !name.startsWith('[')
        ) {
          staticBlogSubroutes.add(name.toLowerCase());
        } else if (
          nextSegments.length === 2 &&
          nextSegments[0] === '[category]' &&
          !name.startsWith('[')
        ) {
          // /:category/catalog/pages is internal. The parent directory has
          // no page of its own, so /:category/catalog remains a product URL.
          if (name === 'catalog') {
            expect(readdirSync(nextDir)).not.toContainEqual(
              expect.stringMatching(/^(?:page|route)\.[jt]sx?$/)
            );
          } else {
            staticCategorySubroutes.add(name.toLowerCase());
          }
        }
        collectRoutes(nextDir, nextSegments);
      }
    }

    collectRoutes(storefrontRoot, []);

    const unclassifiedRoot = [...staticFirstSegments].filter(
      (segment) =>
        segment !== 'products' &&
        !STOREFRONT_STATIC_MARKDOWN_SEGMENTS.has(segment) &&
        !STOREFRONT_HTML_ONLY_ROOT_SEGMENTS.has(segment)
    );
    expect(unclassifiedRoot).toEqual([]);

    const unclassifiedBlog = [...staticBlogSubroutes].filter(
      (segment) => !STOREFRONT_HTML_ONLY_BLOG_SUBROUTES.has(segment)
    );
    expect(unclassifiedBlog).toEqual([]);

    const unclassifiedCategory = [...staticCategorySubroutes].filter(
      (segment) => !STOREFRONT_HTML_ONLY_CATEGORY_SUBROUTES.has(segment)
    );
    expect(unclassifiedCategory).toEqual([]);

    for (const segment of staticFirstSegments) {
      if (STOREFRONT_HTML_ONLY_ROOT_SEGMENTS.has(segment)) {
        expect(
          isStorefrontMarkdownNegotiablePath(`/${segment}`),
          `/${segment} must remain HTML-only`
        ).toBe(false);
        expect(
          isStorefrontMarkdownNegotiablePath(`/${segment}/item`),
          `/${segment}/item must respect the product route`
        ).toBe(segment === 'business');
      }
    }
    for (const subroute of staticBlogSubroutes) {
      expect(
        isStorefrontMarkdownNegotiablePath(`/blog/${subroute}`),
        `/blog/${subroute} must remain HTML-only`
      ).toBe(false);
    }
  });
});
