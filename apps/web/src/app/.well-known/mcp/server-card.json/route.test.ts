// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';

const mockGetMerchantByIdentifierOrAlias = vi.fn();

vi.mock('@/lib/get-merchant-by-identifier-or-alias', () => ({
  getMerchantByIdentifierOrAlias: (...args: unknown[]) =>
    mockGetMerchantByIdentifierOrAlias(...args),
}));

const thirdPartyMerchant = {
  id: 'merchant-acme',
  business_name: 'Acme',
  slug: 'acme',
  custom_domain: 'merchant.example.com',
  is_published: true,
} as CachedMerchant;

const PUBLIC_TOOL_NAMES = [
  'browse_categories',
  'get_brands',
  'get_delivery_fee_info',
  'get_product',
  'get_product_variants',
  'get_store_info',
  'prepare_storefront_cart_link',
  'render_ogabassey_catalog',
  'search_products',
  'update_ogabassey_guest_cart',
];

const ogabasseyMerchant = {
  id: 'merchant-ogabassey',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  custom_domain: 'ogabassey.com',
  is_published: true,
} as CachedMerchant;

function createOgabasseyRequest(): Request {
  return new Request('https://ogabassey.com/.well-known/mcp/server-card.json', {
    headers: { host: 'ogabassey.com' },
  });
}

describe('GET /.well-known/mcp/server-card.json', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMerchantByIdentifierOrAlias.mockImplementation(
      async (identifier: string) => {
        if (identifier === 'ogabassey.com' || identifier === 'ogabassey') {
          return ogabasseyMerchant;
        }
        if (identifier === 'merchant.example.com' || identifier === 'acme') {
          return thirdPartyMerchant;
        }
        return null;
      }
    );
  });
  it('publishes the Ogabassey public MCP server card', async () => {
    const { GET } = await import('./route');
    const response = await GET(createOgabasseyRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(body).toMatchObject({
      $schema:
        'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
      version: '1.0',
      protocolVersion: '2025-06-18',
      serverInfo: {
        name: 'ogabassey-store',
        title: 'Ogabassey Store MCP Server',
        version: '1.0.0',
      },
      transport: {
        type: 'streamable-http',
        endpoint: 'https://mcp.ogabassey.com/mcp',
      },
      authentication: {
        required: false,
      },
    });
    expect(
      body.tools.map((tool: { name: string }) => tool.name).sort()
    ).toEqual(PUBLIC_TOOL_NAMES);
    expect(body.tools).not.toContainEqual(
      expect.objectContaining({ name: 'add_to_cart' })
    );
    expect(body.tools).not.toContainEqual(
      expect.objectContaining({ name: 'create_agentic_checkout_session' })
    );
    expect(body.tools).not.toContainEqual(
      expect.objectContaining({ name: 'check_order' })
    );
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
  });

  it('matches the public MCP lookup and cart schemas', async () => {
    const { GET } = await import('./route');
    const body = await (await GET(createOgabasseyRequest())).json();
    const toolsByName = new Map(
      body.tools.map((tool: { name: string }) => [tool.name, tool])
    );

    expect(toolsByName.get('get_product')).toMatchObject({
      inputSchema: {
        anyOf: [{ required: ['product_id'] }, { required: ['product_name'] }],
        properties: {
          product_id: expect.objectContaining({ type: 'string' }),
          product_name: expect.objectContaining({ type: 'string' }),
        },
      },
    });
    expect(toolsByName.get('get_product_variants')).toMatchObject({
      inputSchema: toolsByName.get('get_product').inputSchema,
    });
    expect(toolsByName.get('prepare_storefront_cart_link')).toMatchObject({
      annotations: {
        destructiveHint: false,
        openWorldHint: false,
        readOnlyHint: true,
      },
      inputSchema: {
        required: ['product_id'],
        properties: {
          quantity: expect.objectContaining({ type: 'integer' }),
        },
      },
    });
    expect(
      toolsByName.get('prepare_storefront_cart_link').inputSchema.properties
    ).not.toHaveProperty('session_id');
    expect(toolsByName.get('update_ogabassey_guest_cart')).toMatchObject({
      annotations: {
        destructiveHint: true,
        openWorldHint: false,
        readOnlyHint: false,
      },
      inputSchema: {
        required: ['product_id'],
        properties: {
          quantity: expect.objectContaining({ type: 'integer' }),
        },
      },
    });
    expect(
      toolsByName.get('update_ogabassey_guest_cart').inputSchema.properties
    ).not.toHaveProperty('session_id');
  });

  it('publishes the search_products intent contract', async () => {
    const { GET } = await import('./route');
    const body = await (await GET(createOgabasseyRequest())).json();
    const searchProducts = body.tools.find(
      (tool: { name: string }) => tool.name === 'search_products'
    );

    expect(searchProducts.description).toContain('intent');
    expect(searchProducts.inputSchema.required).toEqual(
      expect.arrayContaining(['intent'])
    );
    expect(searchProducts.inputSchema.properties.intent).toMatchObject({
      type: 'object',
      required: ['alternatives'],
      properties: {
        alternatives: expect.objectContaining({
          minItems: 1,
          maxItems: 5,
        }),
      },
    });
    const attributeBranches =
      searchProducts.inputSchema.properties.intent.properties.alternatives.items
        .properties.attributes.items.oneOf;
    expect(attributeBranches).toHaveLength(2);
    expect(attributeBranches[0]).toMatchObject({
      properties: {
        key: { enum: expect.arrayContaining(['storage_gb', 'power_w']) },
        operator: { enum: ['eq', 'gte', 'lte'] },
        value: {
          anyOf: [
            { const: 0 },
            { type: 'number', minimum: 0.000001, maximum: 1000000000 },
          ],
        },
      },
    });
    expect(attributeBranches[1]).toMatchObject({
      properties: {
        key: { enum: expect.arrayContaining(['color']) },
        operator: { enum: ['eq'] },
        value: { type: 'string' },
      },
    });
  });

  it('publishes live delivery estimates with checkout confirmation and bounded inputs', async () => {
    const { GET } = await import('./route');
    const body = await (await GET(createOgabasseyRequest())).json();
    const tool = body.tools.find(
      (candidate: { name: string }) =>
        candidate.name === 'get_delivery_fee_info'
    );

    expect(tool).toMatchObject({
      title: 'Check Delivery Fee Information',
      description: expect.stringContaining(
        'Get live GIG Logistics delivery estimates'
      ),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
      inputSchema: {
        required: ['state'],
        properties: {
          state: expect.objectContaining({ type: 'string' }),
          city: expect.objectContaining({ type: 'string' }),
          items: expect.objectContaining({
            type: 'array',
            minItems: 1,
            maxItems: 5,
          }),
          delivery_preference: expect.objectContaining({
            enum: ['door', 'pickup_station'],
          }),
        },
      },
    });
    expect(tool.description).toContain('Weight is per unit');
    expect(tool.description).toContain('Never invent rates or weights');
    expect(tool.description).toContain('must be confirmed at checkout');
    expect(tool.description).toContain('does not modify a cart');
    expect(tool.inputSchema.properties).not.toHaveProperty('address');
    expect(tool.inputSchema.properties).not.toHaveProperty('estimated_weight');
  });
  it('withholds MCP discovery with 404 on non-Ogabassey storefront hosts until MCP runtime supports tenant scoping', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'https://merchant.example.com/.well-known/mcp/server-card.json',
        {
          headers: { host: 'merchant.example.com' },
        }
      )
    );
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, noarchive');
    expect(body).toEqual({
      error: 'MCP discovery is not enabled for this storefront',
    });
  });

  it('cannot be bypassed on an opted-out host by spoofing x-merchant-slug or x-forwarded-host', async () => {
    mockGetMerchantByIdentifierOrAlias.mockImplementation(
      async (identifier: string) => {
        if (identifier === 'victim.example') {
          return {
            ...thirdPartyMerchant,
            slug: 'victim',
            custom_domain: 'victim.example',
            storefront_brand_settings: { allow_agent_discovery: false },
          } as CachedMerchant;
        }
        if (identifier === 'ogabassey' || identifier === 'ogabassey.com') {
          return {
            id: 'merchant-ogabassey',
            business_name: 'Ogabassey',
            slug: 'ogabassey',
            custom_domain: 'ogabassey.com',
            is_published: true,
          } as CachedMerchant;
        }
        return null;
      }
    );

    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://victim.example/.well-known/mcp/server-card.json', {
        headers: {
          host: 'victim.example',
          'x-merchant-slug': 'ogabassey',
          'x-custom-domain': 'ogabassey.com',
          'x-forwarded-host': 'ogabassey.com',
        },
      })
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: 'Agent discovery is disabled for this storefront.',
    });
    expect(mockGetMerchantByIdentifierOrAlias).toHaveBeenCalledWith(
      'victim.example'
    );
    expect(mockGetMerchantByIdentifierOrAlias).not.toHaveBeenCalledWith(
      'ogabassey'
    );
  });

  it('fails closed with retryable 503 when storefront merchant lookup throws', async () => {
    mockGetMerchantByIdentifierOrAlias.mockRejectedValueOnce(
      new Error('db timeout')
    );

    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://ogabassey.com/.well-known/mcp/server-card.json', {
        headers: { host: 'ogabassey.com' },
      })
    );

    expect(response.status).toBe(503);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('retry-after')).toBe('60');
  });

  it('fails closed with a no-store 404 when called without a request', async () => {
    const { GET } = await import('./route');
    const response = await GET();

    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, noarchive');
  });

  it('serializes the renderer contract with native Zod 4 JSON Schema support', async () => {
    const { GET } = await import('./route');
    const body = await (await GET(createOgabasseyRequest())).json();
    const renderer = body.tools.find(
      (tool: { name: string }) => tool.name === 'render_ogabassey_catalog'
    );
    // Cross-item product_id uniqueness is a runtime refinement; discovery
    // consumers receive the rule in the description instead of uniqueItems,
    // which would compare whole objects rather than product_id values.
    expect(renderer.description).toContain('Pass each product_id once');
    expect(
      renderer.inputSchema.properties.products.uniqueItems
    ).toBeUndefined();
    expect(renderer.inputSchema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['products'],
      properties: {
        products: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['product_id'],
            properties: {
              product_id: { type: 'string', minLength: 1, maxLength: 80 },
              matched_option: expect.objectContaining({ type: 'object' }),
            },
          },
        },
      },
    });
  });
});
