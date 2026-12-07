// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { GET } from './route';

describe('GET /.well-known/mcp', () => {
  it('serves the standard MCP server card at the /.well-known/mcp alias', async () => {
    const response = await GET(
      new Request('https://ogabassey.com/.well-known/mcp', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(body).toMatchObject({
      $schema:
        'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
      version: '1.0',
      serverInfo: {
        name: 'ogabassey-store',
        title: 'Ogabassey Store MCP Server',
      },
    });
  });

  it('keeps third-party storefront metadata free of Ogabassey branding', async () => {
    const response = await GET(
      new Request('https://acme.example/.well-known/mcp', {
        headers: { host: 'acme.example' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.serverInfo.name).toBe('baci-storefront');
    expect(body.description).not.toMatch(/ogabassey/i);
  });
});
