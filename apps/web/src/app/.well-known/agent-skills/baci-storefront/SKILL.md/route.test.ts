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
  template_id: 'ogabassey',
  custom_domain: 'ogabassey.com',
  is_published: true,
} as CachedMerchant;

const thirdPartyMerchant = {
  id: 'merchant-acme',
  business_name: 'Acme: Electronics',
  business_type: 'electronics',
  slug: 'acme',
  custom_domain: 'merchant.example.com',
  is_published: true,
  feature_settings: { repairs_catalog_enabled: true },
} as CachedMerchant;

describe('GET /.well-known/agent-skills/baci-storefront/SKILL.md', () => {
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

  it('serves tenant-aware skill markdown with YAML-quoted descriptions and omits Ogabassey-only OpenAPI/MCP links', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'https://ogabassey.com/.well-known/agent-skills/baci-storefront/SKILL.md',
        {
          headers: { host: 'merchant.example.com' },
        }
      )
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
    expect(body).toContain('name: baci-storefront');
    expect(body).toContain(
      'description: "Use when browsing, searching, comparing products, checking availability or delivery estimates, or preparing a guest cart on Acme: Electronics via agent-commerce discovery."'
    );
    expect(body).toContain('## When to Use');
    expect(body).toContain('# Acme: Electronics Storefront Agent Skill');
    expect(body).not.toContain('# Ogabassey Storefront Agent Skill');
    expect(body).not.toContain('/openapi.json');
    expect(body).not.toContain('update_storefront_guest_cart');
    expect(body).not.toContain('render_storefront_catalog');
    expect(body).not.toContain('https://mcp.ogabassey.com/mcp');
    expect(body).not.toContain('/.well-known/mcp/server-card.json');
    expect(body).not.toContain('## Useful MCP Tools');
    expect(body).toContain('https://merchant.example.com/.well-known/ucp');
    expect(body).toContain(
      'https://merchant.example.com/feeds/agent-repairs.jsonl'
    );
  });

  it('serves Ogabassey-scoped skill metadata, OpenAPI, and registered MCP tools on ogabassey.com', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'https://ogabassey.com/.well-known/agent-skills/baci-storefront/SKILL.md',
        {
          headers: { host: 'ogabassey.com' },
        }
      )
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain('# Ogabassey Storefront Agent Skill');
    expect(body).toContain('https://ogabassey.com/openapi.json');
    expect(body).toContain('update_ogabassey_guest_cart');
    expect(body).toContain('https://mcp.ogabassey.com/mcp');
    expect(body).toContain(
      'https://ogabassey.com/.well-known/mcp/server-card.json'
    );
    expect(body).toContain('## Useful MCP Tools');
    expect(body).toContain('## When to Use');
  });

  it('fails closed with retryable 503 when storefront merchant resolution fails', async () => {
    mockGetMerchantByIdentifierOrAlias.mockRejectedValueOnce(
      new Error('db unreachable')
    );

    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'https://merchant.example.com/.well-known/agent-skills/baci-storefront/SKILL.md',
        {
          headers: { host: 'merchant.example.com' },
        }
      )
    );

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('retry-after')).toBe('60');
  });

  it('omits repairs catalog links on platform hosts with no resolved merchant', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'https://usebaci.com/.well-known/agent-skills/baci-storefront/SKILL.md',
        { headers: { host: 'usebaci.com' } }
      )
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).not.toContain('agent-repairs.jsonl');
  });
});
