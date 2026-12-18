import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import {
  buildLlmMarkdownRewriteResponse,
  buildPostHogRelayPassThroughResponse,
  toLlmApiPath,
} from './machine-responses';

describe('machine route responses', () => {
  it('keeps the relay path and strips credentials before origin forwarding', () => {
    const request = new NextRequest('https://shop.example/baci-relay/e', {
      headers: { authorization: 'Bearer token' },
    });
    const response = buildPostHogRelayPassThroughResponse(
      request,
      '/baci-relay/e',
      'Mozilla',
      'shop.example'
    );
    expect(
      response.headers.get('x-middleware-request-authorization')
    ).toBeNull();
  });

  it('marks explicit .md rewrites as mirrors for the LLM handler', () => {
    const request = new NextRequest('https://shop.example/phones/x.md');
    const response = buildLlmMarkdownRewriteResponse({
      request,
      targetPathname: '/api/llm/shop/phones/x',
      headers: new Headers(),
      pathname: '/phones/x.md',
      hostname: 'shop.example',
      userAgent: 'agent/1.0',
    });

    expect(
      response.headers.get('x-middleware-request-x-baci-markdown-mirror')
    ).toBe('explicit');
  });

  it('strips a spoofed mirror marker from negotiated canonical-URL rewrites', () => {
    const request = new NextRequest('https://shop.example/phones/x', {
      headers: {
        accept: 'text/markdown',
        'x-baci-markdown-mirror': 'explicit',
      },
    });
    const response = buildLlmMarkdownRewriteResponse({
      request,
      targetPathname: '/api/llm/shop/phones/x',
      headers: new Headers(request.headers),
      pathname: '/phones/x',
      hostname: 'shop.example',
      userAgent: 'agent/1.0',
    });

    expect(
      response.headers.get('x-middleware-request-x-baci-markdown-mirror')
    ).toBeNull();
  });

  it('maps a storefront markdown document to its merchant LLM API path', () => {
    expect(toLlmApiPath('/llms.txt', 'shop')).toBe('/api/llm/shop/llms.txt');
  });

  it('applies security headers and Vary: Accept on markdown rewrites without overriding downstream cache headers', () => {
    const request = new NextRequest('https://shop.example/faq', {
      headers: { accept: 'text/markdown' },
    });
    const response = buildLlmMarkdownRewriteResponse({
      request,
      targetPathname: '/api/llm/shop/faq',
      headers: new Headers(),
      pathname: '/faq',
      hostname: 'shop.example',
      userAgent: 'is-agentic/1.0',
    });

    expect(response.headers.get('x-middleware-rewrite')).toBe(
      'https://shop.example/api/llm/shop/faq'
    );
    expect(response.headers.get('Vary')).toBe('Accept');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    expect(response.headers.get('Content-Security-Policy')).toContain(
      "default-src 'self'"
    );
    expect(response.headers.get('Strict-Transport-Security')).toContain(
      'max-age=31536000'
    );
    expect(response.headers.get('Cache-Control')).toBeNull();
  });
});
