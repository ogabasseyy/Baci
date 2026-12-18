// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import { GET } from './route';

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

const acmeMerchant = {
  id: 'merchant-acme',
  business_name: 'Acme',
  slug: 'acme',
  custom_domain: 'acme.example',
  is_published: true,
} as CachedMerchant;

describe('GET /.well-known/mcp', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMerchantByIdentifierOrAlias.mockImplementation(
      async (identifier: string) => {
        if (identifier === 'ogabassey' || identifier === 'ogabassey.com') {
          return ogabasseyMerchant;
        }
        if (identifier === 'acme' || identifier === 'acme.example') {
          return acmeMerchant;
        }
        return null;
      }
    );
  });

  it('serves the public Streamable HTTP MCP manifest at the /.well-known/mcp alias', async () => {
    const response = await GET(
      new Request('https://ogabassey.com/.well-known/mcp', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('link')).toBe(
      '<https://ogabassey.com/.well-known/mcp/server-card.json>; rel="alternate"; type="application/json"'
    );
    expect(body).toMatchObject({
      $schema:
        'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
      version: '1.0',
      serverInfo: {
        name: 'ogabassey-store',
        title: 'Ogabassey MCP Server',
      },
      transport: {
        type: 'streamable-http',
        endpoint: 'https://ogabassey.com/api/mcp',
      },
    });
  });

  it('serves tenant-scoped public MCP discovery for third-party published storefronts', async () => {
    const response = await GET(
      new Request('https://acme.example/.well-known/mcp', {
        headers: { host: 'acme.example' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('link')).toBeNull();
    expect(body).toMatchObject({
      serverInfo: {
        name: 'acme-store',
        title: 'Acme MCP Server',
      },
      transport: {
        type: 'streamable-http',
        endpoint: 'https://acme.example/api/mcp',
      },
    });
  });

  it('fails closed with retryable 503 when storefront merchant lookup throws', async () => {
    mockGetMerchantByIdentifierOrAlias.mockRejectedValueOnce(
      new Error('db timeout')
    );

    const response = await GET(
      new Request('https://ogabassey.com/.well-known/mcp', {
        headers: { host: 'ogabassey.com' },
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
