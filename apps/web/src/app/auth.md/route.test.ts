// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';

const mockGetMerchantByIdentifierOrAlias = vi.fn();

vi.mock('@/lib/get-merchant-by-identifier-or-alias', () => ({
  getMerchantByIdentifierOrAlias: (...args: unknown[]) =>
    mockGetMerchantByIdentifierOrAlias(...args),
}));

const ogabasseyMerchant = {
  id: 'merchant-ogabassey',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  custom_domain: 'ogabassey.com',
  is_published: true,
} as CachedMerchant;

const thirdPartyMerchant = {
  id: 'merchant-acme',
  business_name: 'Acme Store',
  slug: 'acme',
  custom_domain: 'merchant.example.com',
  is_published: true,
} as CachedMerchant;

describe('GET /auth.md', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMerchantByIdentifierOrAlias.mockImplementation(
      async (identifier: string) => {
        if (identifier === 'ogabassey' || identifier === 'ogabassey.com') {
          return ogabasseyMerchant;
        }
        if (identifier === 'acme' || identifier === 'merchant.example.com') {
          return thirdPartyMerchant;
        }
        return null;
      }
    );
  });

  it('serves tenant-aware agent auth guidance and omits Ogabassey-only OpenAPI/MCP links on third-party hosts', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/auth.md', {
        headers: { host: 'merchant.example.com' },
      })
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/markdown');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vary')).toBe('Accept');
    expect(response.headers.get('x-robots-tag')).toBe('noarchive');
    expect(body).toContain('# auth.md');
    expect(body).toContain('Acme Store publishes agent authentication');
    expect(body).not.toMatch(/ogabassey/i);
    expect(body).not.toContain('/openapi.json');
    expect(body).not.toContain('/.well-known/mcp/server-card.json');
    expect(body).toContain('https://merchant.example.com/.well-known/mcp.json');
    expect(body).toContain('https://merchant.example.com/api/mcp');
    expect(body).toContain('## Versioning, Deprecation & Rate Limits');
    expect(body).toContain(
      'https://usebaci.com/developers#versioning-and-deprecation'
    );
    expect(response.headers.get('ratelimit-limit')).toBe('50');
    expect(response.headers.get('ratelimit-policy')).toBe('50;w=60');
    expect(body).toContain('https://merchant.example.com/agent-commerce.json');
    expect(body).toContain(
      'https://merchant.example.com/.well-known/oauth-protected-resource'
    );
    expect(body).toContain(
      'https://merchant.example.com/.well-known/oauth-authorization-server'
    );
    expect(body).toContain('## agent_auth');
    expect(body).toContain('skill: https://merchant.example.com/auth.md');
    expect(body).toContain(
      'identity_endpoint: https://merchant.example.com/.well-known/agent-auth'
    );
    expect(body).toContain(
      'claim_endpoint: https://merchant.example.com/.well-known/agent-auth/claim'
    );
    expect(body).toContain(
      'register_uri: https://merchant.example.com/.well-known/agent-auth'
    );
    expect(body).toContain(
      'claim_uri: https://merchant.example.com/.well-known/agent-auth/claim'
    );
    expect(body).toContain('credential_types_supported: api_key');
    expect(body).toContain('bearer_hmac');
    expect(body).toContain('Authorization: Bearer <credential>');
    expect(body).toContain('read-only catalog');
    expect(body).toContain('approved\nintegrations after review');
    expect(body).toContain('409 responses as recoverable checkout');
  });

  it('publishes Ogabassey branding, OpenAPI, and MCP discovery links on ogabassey.com', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/auth.md', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain('Ogabassey publishes agent authentication');
    expect(body).toContain('https://ogabassey.com/openapi.json');
    expect(body).toContain(
      'https://ogabassey.com/.well-known/mcp/server-card.json'
    );
    expect(body).toContain('https://ogabassey.com/.well-known/mcp.json');
  });

  it('fails closed with retryable 503 when storefront merchant resolution fails', async () => {
    mockGetMerchantByIdentifierOrAlias.mockRejectedValueOnce(
      new Error('db unreachable')
    );

    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://merchant.example.com/auth.md', {
        headers: { host: 'merchant.example.com' },
      })
    );

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('retry-after')).toBe('60');
  });
});
