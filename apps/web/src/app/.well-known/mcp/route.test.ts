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

  it('returns 404 for third-party storefronts until MCP runtime supports tenant scoping', async () => {
    const response = await GET(
      new Request('https://acme.example/.well-known/mcp', {
        headers: { host: 'acme.example' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body).toEqual({
      error: 'MCP discovery is not enabled for this storefront',
    });
  });
});
