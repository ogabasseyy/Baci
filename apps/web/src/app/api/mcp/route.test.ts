// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS } from '@/lib/agentic/public-mcp-http';
import type { CachedMerchant } from '@/lib/cached-data';
import { GET, OPTIONS, POST } from './route';

const mockGetMerchantByIdentifierOrAlias = vi.fn();
const mockCreateAnonClient = vi.fn();
const mockExecuteTool = vi.fn();

vi.mock('@/lib/get-merchant-by-identifier-or-alias', () => ({
  getMerchantByIdentifierOrAlias: (...args: unknown[]) =>
    mockGetMerchantByIdentifierOrAlias(...args),
}));

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => mockCreateAnonClient(),
}));

vi.mock('@/lib/agentic/public-mcp-tools', () => ({
  executePublicStorefrontMcpTool: (...args: unknown[]) =>
    mockExecuteTool(...args),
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
  business_name: 'Acme Store',
  slug: 'acme',
  custom_domain: 'acme.example',
  is_published: true,
} as CachedMerchant;

function createMcpRequest(
  host: string,
  body: unknown,
  extraHeaders: Record<string, string> = {}
): Request {
  return new Request(`https://${host}/api/mcp`, {
    method: 'POST',
    headers: {
      host,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...extraHeaders,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('/api/mcp Streamable HTTP MCP route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateAnonClient.mockReturnValue({});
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

  it('supports 2025-11-25 and 2025-06-18 and negotiates initialize cleanly', async () => {
    expect(SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS).toEqual([
      '2025-11-25',
      '2025-06-18',
    ]);

    const response = await POST(
      createMcpRequest('acme.example', {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          clientInfo: { name: 'legacy-client', version: '1.0' },
        },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('mcp-protocol-version')).toBe('2025-11-25');
    expect(response.headers.get('ratelimit-limit')).toBe('60');
    expect(response.headers.get('ratelimit-policy')).toBe('60;w=60');
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(body).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: {
        protocolVersion: '2025-11-25',
        capabilities: { tools: { listChanged: false } },
        serverInfo: {
          name: 'acme-store',
          title: 'Acme Store MCP Server',
          version: '1.0.0',
        },
      },
    });

    const v20250618Res = await POST(
      createMcpRequest('acme.example', {
        jsonrpc: '2.0',
        id: 2,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          clientInfo: { name: 'v0618-client', version: '1.0' },
        },
      })
    );
    expect(v20250618Res.status).toBe(200);
    expect(v20250618Res.headers.get('mcp-protocol-version')).toBe('2025-06-18');
    expect((await v20250618Res.json()).result.protocolVersion).toBe(
      '2025-06-18'
    );
  });

  it('enforces Origin (403), Accept (406), and non-initialize MCP-Protocol-Version (400) per Streamable HTTP 2025-06-18', async () => {
    const badOriginRes = await POST(
      createMcpRequest(
        'ogabassey.com',
        { jsonrpc: '2.0', id: 1, method: 'initialize' },
        { origin: 'https://evil.example' }
      )
    );
    expect(badOriginRes.status).toBe(403);
    expect(mockGetMerchantByIdentifierOrAlias).not.toHaveBeenCalled();

    const sameOriginRes = await POST(
      createMcpRequest(
        'ogabassey.com',
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-06-18' },
        },
        { origin: 'https://ogabassey.com' }
      )
    );
    expect(sameOriginRes.status).toBe(200);
    expect(sameOriginRes.headers.get('access-control-allow-origin')).toBe(
      'https://ogabassey.com'
    );

    const badAcceptRes = await POST(
      new Request('https://ogabassey.com/api/mcp', {
        method: 'POST',
        headers: {
          host: 'ogabassey.com',
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      })
    );
    expect(badAcceptRes.status).toBe(406);

    const missingContentTypeRes = await POST(
      new Request('https://ogabassey.com/api/mcp', {
        method: 'POST',
        headers: {
          host: 'ogabassey.com',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      })
    );
    expect(missingContentTypeRes.status).toBe(415);

    const textPlainContentTypeRes = await POST(
      new Request('https://ogabassey.com/api/mcp', {
        method: 'POST',
        headers: {
          host: 'ogabassey.com',
          accept: 'application/json, text/event-stream',
          'content-type': 'text/plain',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      })
    );
    expect(textPlainContentTypeRes.status).toBe(415);

    const missingHeaderListRes = await POST(
      createMcpRequest('ogabassey.com', {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      })
    );
    expect(missingHeaderListRes.status).toBe(400);
    expect((await missingHeaderListRes.json()).error).toMatchObject({
      code: -32600,
      message: expect.stringContaining('2025-03-26'),
    });

    const missingHeaderPingRes = await POST(
      createMcpRequest('ogabassey.com', {
        jsonrpc: '2.0',
        id: 3,
        method: 'ping',
      })
    );
    expect(missingHeaderPingRes.status).toBe(400);
    expect((await missingHeaderPingRes.json()).error).toMatchObject({
      code: -32600,
      message: expect.stringContaining('2025-03-26'),
    });

    const unsupportedHeaderRes = await POST(
      createMcpRequest(
        'ogabassey.com',
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        { 'mcp-protocol-version': '2024-11-05' }
      )
    );
    expect(unsupportedHeaderRes.status).toBe(400);
    expect((await unsupportedHeaderRes.json()).error).toMatchObject({
      code: -32600,
      message: expect.stringContaining('2025-06-18'),
    });

    const unsupportedNotifHeaderRes = await POST(
      createMcpRequest(
        'ogabassey.com',
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { 'mcp-protocol-version': '2025-03-26' }
      )
    );
    expect(unsupportedNotifHeaderRes.status).toBe(400);
    expect(await unsupportedNotifHeaderRes.text()).toBe('');

    const missingNotifHeaderRes = await POST(
      createMcpRequest('ogabassey.com', {
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      })
    );
    expect(missingNotifHeaderRes.status).toBe(400);
    expect(await missingNotifHeaderRes.text()).toBe('');
  });

  it('returns 202 Accepted for notifications/initialized with supported protocol header', async () => {
    const response = await POST(
      createMcpRequest(
        'ogabassey.com',
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { 'mcp-protocol-version': '2025-06-18' }
      )
    );

    expect(response.status).toBe(202);
    expect(response.headers.get('mcp-protocol-version')).toBe('2025-06-18');
  });

  it('handles ping and tools/list with read-only public catalog tools', async () => {
    const pingRes = await POST(
      createMcpRequest(
        'ogabassey.com',
        {
          jsonrpc: '2.0',
          id: 'p-1',
          method: 'ping',
        },
        { 'mcp-protocol-version': '2025-06-18' }
      )
    );
    expect(await pingRes.json()).toEqual({
      jsonrpc: '2.0',
      id: 'p-1',
      result: {},
    });

    const listRes = await POST(
      createMcpRequest(
        'ogabassey.com',
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/list',
        },
        { 'mcp-protocol-version': '2025-06-18' }
      )
    );
    const listBody = await listRes.json();

    expect(listRes.status).toBe(200);
    expect(
      listBody.result.tools.map((tool: { name: string }) => tool.name)
    ).toEqual([
      'search_products',
      'get_product',
      'browse_categories',
      'get_store_info',
    ]);
    for (const tool of listBody.result.tools) {
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.annotations.destructiveHint).toBe(false);
    }
    const getProductTool = listBody.result.tools.find(
      (tool: { name: string }) => tool.name === 'get_product'
    );
    expect(getProductTool.inputSchema.oneOf).toEqual([
      { required: ['product_id'] },
      { required: ['slug'] },
    ]);
  });

  it('executes tools/call using the anon Supabase client scoped strictly to the Host merchant', async () => {
    mockExecuteTool.mockResolvedValueOnce({
      ok: true,
      result: {
        payload: { store: 'Ogabassey', count: 1, products: [{ id: 'p-1' }] },
      },
    });

    const response = await POST(
      createMcpRequest(
        'ogabassey.com',
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'search_products',
            arguments: { query: 'iphone 16', limit: 5 },
          },
        },
        { 'mcp-protocol-version': '2025-06-18' }
      )
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mockCreateAnonClient).toHaveBeenCalledTimes(1);
    expect(mockExecuteTool).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'https://ogabassey.com',
        merchant: ogabasseyMerchant,
        toolName: 'search_products',
        args: { query: 'iphone 16', limit: 5 },
      })
    );
    expect(body.result.structuredContent).toEqual({
      store: 'Ogabassey',
      count: 1,
      products: [{ id: 'p-1' }],
    });
  });

  it('returns JSON-RPC error codes for malformed JSON, invalid envelope, unknown method, invalid tool params, and tool exceptions', async () => {
    const parseErr = await POST(createMcpRequest('ogabassey.com', '{not-json'));
    expect(parseErr.status).toBe(400);
    expect((await parseErr.json()).error.code).toBe(-32700);

    const invalidReq = await POST(
      createMcpRequest('ogabassey.com', {
        jsonrpc: '1.0',
        id: 1,
        method: 'ping',
      })
    );
    expect(invalidReq.status).toBe(400);
    expect((await invalidReq.json()).error.code).toBe(-32600);

    const idLessCall = await POST(
      createMcpRequest(
        'ogabassey.com',
        {
          jsonrpc: '2.0',
          method: 'tools/call',
          params: { name: 'get_store_info' },
        },
        { 'mcp-protocol-version': '2025-06-18' }
      )
    );
    expect(idLessCall.status).toBe(400);
    expect((await idLessCall.json()).error.code).toBe(-32600);

    const nullIdCall = await POST(
      createMcpRequest('ogabassey.com', {
        jsonrpc: '2.0',
        id: null,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18' },
      })
    );
    expect(nullIdCall.status).toBe(400);
    expect((await nullIdCall.json()).error.code).toBe(-32600);

    const malformedInit = await POST(
      createMcpRequest('ogabassey.com', {
        jsonrpc: '2.0',
        id: 10,
        method: 'initialize',
        params: { protocolVersion: 12345 },
      })
    );
    expect(malformedInit.status).toBe(200);
    expect((await malformedInit.json()).error.code).toBe(-32602);

    const garbageVersionInit = await POST(
      createMcpRequest('ogabassey.com', {
        jsonrpc: '2.0',
        id: 11,
        method: 'initialize',
        params: { protocolVersion: 'not-a-version' },
      })
    );
    expect(garbageVersionInit.status).toBe(200);
    expect((await garbageVersionInit.json()).error.code).toBe(-32602);

    const methodNotFound = await POST(
      createMcpRequest(
        'ogabassey.com',
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'resources/list',
        },
        { 'mcp-protocol-version': '2025-06-18' }
      )
    );
    expect(methodNotFound.status).toBe(200);
    expect((await methodNotFound.json()).error.code).toBe(-32601);

    const invalidTool = await POST(
      createMcpRequest(
        'ogabassey.com',
        {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name: 'delete_database' },
        },
        { 'mcp-protocol-version': '2025-06-18' }
      )
    );
    expect(invalidTool.status).toBe(200);
    expect((await invalidTool.json()).error.code).toBe(-32602);

    mockExecuteTool.mockRejectedValueOnce(new Error('unexpected failure'));
    const internalErr = await POST(
      createMcpRequest(
        'ogabassey.com',
        {
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: { name: 'get_store_info' },
        },
        { 'mcp-protocol-version': '2025-06-18' }
      )
    );
    expect(internalErr.status).toBe(500);
    expect((await internalErr.json()).error).toEqual({
      code: -32603,
      message: 'Internal error while executing MCP tool',
    });
  });

  it('fails closed on platform hosts, opted-out storefronts (even with spoofed headers), and transient lookup errors', async () => {
    const platformRes = await POST(
      new Request('https://usebaci.com/api/mcp', {
        method: 'POST',
        headers: {
          host: 'usebaci.com',
          accept: '*/*',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      })
    );
    expect(platformRes.status).toBe(404);

    mockGetMerchantByIdentifierOrAlias.mockImplementation(
      async (identifier: string) => {
        if (identifier === 'victim.example') {
          return {
            ...acmeMerchant,
            slug: 'victim',
            custom_domain: 'victim.example',
            storefront_brand_settings: { allow_agent_discovery: false },
          } as CachedMerchant;
        }
        return ogabasseyMerchant;
      }
    );

    const optedOutRes = await POST(
      new Request('https://victim.example/api/mcp', {
        method: 'POST',
        headers: {
          host: 'victim.example',
          accept: '*/*',
          'content-type': 'application/json',
          'x-merchant-slug': 'ogabassey',
          'x-forwarded-host': 'ogabassey.com',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      })
    );
    expect(optedOutRes.status).toBe(404);
    expect(mockGetMerchantByIdentifierOrAlias).toHaveBeenCalledWith(
      'victim.example'
    );
    expect(mockGetMerchantByIdentifierOrAlias).not.toHaveBeenCalledWith(
      'ogabassey'
    );

    mockGetMerchantByIdentifierOrAlias.mockRejectedValueOnce(
      new Error('db timeout')
    );
    const unavailableRes = await POST(
      createMcpRequest('ogabassey.com', {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
      })
    );
    expect(unavailableRes.status).toBe(503);
    expect(unavailableRes.headers.get('retry-after')).toBe('60');
  });

  it('gates OPTIONS and GET through the same storefront discovery checks and returns 204/405 for eligible hosts', async () => {
    const sameOriginOptions = await OPTIONS(
      new Request('https://ogabassey.com/api/mcp', {
        method: 'OPTIONS',
        headers: { host: 'ogabassey.com', origin: 'https://ogabassey.com' },
      })
    );
    expect(sameOriginOptions.status).toBe(204);
    expect(sameOriginOptions.headers.get('access-control-allow-origin')).toBe(
      'https://ogabassey.com'
    );
    expect(sameOriginOptions.headers.get('access-control-allow-methods')).toBe(
      'POST, OPTIONS'
    );

    const crossOriginOptions = await OPTIONS(
      new Request('https://ogabassey.com/api/mcp', {
        method: 'OPTIONS',
        headers: { host: 'ogabassey.com', origin: 'https://evil.example' },
      })
    );
    expect(crossOriginOptions.status).toBe(403);

    const platformOptions = await OPTIONS(
      new Request('https://usebaci.com/api/mcp', {
        method: 'OPTIONS',
        headers: { host: 'usebaci.com' },
      })
    );
    expect(platformOptions.status).toBe(404);

    const platformGet = await GET(
      new Request('https://usebaci.com/api/mcp', {
        method: 'GET',
        headers: { host: 'usebaci.com' },
      })
    );
    expect(platformGet.status).toBe(404);

    mockGetMerchantByIdentifierOrAlias.mockResolvedValueOnce({
      ...acmeMerchant,
      slug: 'victim',
      custom_domain: 'victim.example',
      storefront_brand_settings: { allow_agent_discovery: false },
    } as CachedMerchant);
    const optedOutOptions = await OPTIONS(
      new Request('https://victim.example/api/mcp', {
        method: 'OPTIONS',
        headers: { host: 'victim.example' },
      })
    );
    expect(optedOutOptions.status).toBe(404);

    mockGetMerchantByIdentifierOrAlias.mockResolvedValueOnce({
      ...acmeMerchant,
      slug: 'victim',
      custom_domain: 'victim.example',
      storefront_brand_settings: { allow_agent_discovery: false },
    } as CachedMerchant);
    const optedOutGet = await GET(
      new Request('https://victim.example/api/mcp', {
        method: 'GET',
        headers: { host: 'victim.example' },
      })
    );
    expect(optedOutGet.status).toBe(404);

    const getRes = await GET(
      new Request('https://ogabassey.com/api/mcp', {
        method: 'GET',
        headers: { host: 'ogabassey.com' },
      })
    );
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get('allow')).toBe('POST, OPTIONS');
    expect(getRes.headers.get('ratelimit-limit')).toBe('60');
  });
});
