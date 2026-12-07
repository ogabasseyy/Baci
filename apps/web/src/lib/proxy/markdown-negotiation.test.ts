import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import {
  acceptsMarkdown,
  buildNegotiatedMarkdownNotFoundResponse,
  isMarkdownNegotiableRequest,
  resolvePlatformMarkdownPath,
} from './markdown-negotiation';

describe('markdown content negotiation', () => {
  it('detects explicit text/markdown preference with RFC 9110 q-values', () => {
    expect(acceptsMarkdown('text/markdown')).toBe(true);
    expect(acceptsMarkdown('text/markdown, text/html;q=0.9')).toBe(true);
    expect(acceptsMarkdown('text/html, text/markdown')).toBe(true);
    expect(acceptsMarkdown('text/markdown;q=0.8, text/html;q=0.8')).toBe(true);
    expect(acceptsMarkdown('text/html, text/markdown;q=0.5')).toBe(false);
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
    expect(getResponse.headers.get('Vary')).toBe('Accept');
    expect(getResponse.headers.get('X-Robots-Tag')).toContain('noindex');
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
});
