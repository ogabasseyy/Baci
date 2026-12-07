// @vitest-environment node

import { describe, expect, it } from 'vitest';

describe('GET /.well-known/agent-skills/baci-storefront/SKILL.md', () => {
  it('serves the Baci storefront agent skill as markdown with tenant-aware Use-when guidance', async () => {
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
      'public, max-age=3600, s-maxage=3600'
    );
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vary')).toBe('Accept');
    expect(response.headers.get('x-robots-tag')).toBe('noarchive');
    expect(body).toContain('name: baci-storefront');
    expect(body).toContain('description: Use when ');
    expect(body).toContain('## When to Use');
    expect(body).toContain('# Baci Storefront Agent Skill');
    expect(body).not.toContain('# Ogabassey Storefront Agent Skill');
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

  it('serves Ogabassey-scoped skill metadata and registered MCP tools on ogabassey.com', async () => {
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

    expect(body).toContain('# Ogabassey Storefront Agent Skill');
    expect(body).toContain('update_ogabassey_guest_cart');
    expect(body).toContain('https://mcp.ogabassey.com/mcp');
    expect(body).toContain(
      'https://ogabassey.com/.well-known/mcp/server-card.json'
    );
    expect(body).toContain('## Useful MCP Tools');
    expect(body).toContain('## When to Use');
  });
});
