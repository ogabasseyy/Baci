import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  buildAgenticDiscoveryHeaders,
  withDiscoveryRateLimitHeaders,
} from '@/lib/agentic/agentic-response-headers';
import {
  PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION,
  SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS,
} from '@/lib/agentic/public-mcp-http';
import {
  resolveStorefrontAgentDisplayName,
  resolveStorefrontAgentMerchant,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import { buildStorefrontAgentDiscoveryGateResponse } from '@/lib/agentic/storefront-agent-discovery-response';
import { buildRequestBaseUrl } from '@/lib/storefront-host';
import {
  publicMcpBrowseCategoriesArgsSchema,
  publicMcpGetProductArgsSchema,
  publicMcpGetStoreInfoArgsSchema,
  publicMcpSearchProductsArgsSchema,
} from '@/schemas/public-mcp-request';

export {
  PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION,
  SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS,
};

const READ_ONLY_TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const PUBLIC_STOREFRONT_MCP_TOOLS = [
  {
    name: 'search_products',
    title: 'Search Store Products',
    description:
      'Search active products in this storefront by keyword, category, brand, condition, or price range.',
    inputSchema: {
      ...z.toJSONSchema(publicMcpSearchProductsArgsSchema, {
        target: 'draft-7',
        io: 'input',
      }),
      required: [],
    },
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
  },
  {
    name: 'get_product',
    title: 'Get Product Details',
    description:
      'Fetch live pricing, availability, conditions, and canonical URL for one active storefront product by exactly one of product_id or slug.',
    inputSchema: {
      ...z.toJSONSchema(publicMcpGetProductArgsSchema, {
        target: 'draft-7',
        io: 'input',
      }),
      required: [],
      oneOf: [{ required: ['product_id'] }, { required: ['slug'] }],
    },
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
  },
  {
    name: 'browse_categories',
    title: 'Browse Store Categories',
    description:
      'List active product categories and their canonical storefront URLs.',
    inputSchema: {
      ...z.toJSONSchema(publicMcpBrowseCategoriesArgsSchema, {
        target: 'draft-7',
        io: 'input',
      }),
      required: [],
    },
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
  },
  {
    name: 'get_store_info',
    title: 'Get Store Information',
    description:
      'Return public store description, support contact channels, shipping, returns, warranty summaries, and policy URLs.',
    inputSchema: {
      ...z.toJSONSchema(publicMcpGetStoreInfoArgsSchema, {
        target: 'draft-7',
        io: 'input',
      }),
      required: [],
    },
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
  },
] as const;

function buildMcpUnavailableResponse(): NextResponse {
  return NextResponse.json(
    { error: 'MCP discovery is only available on published storefront hosts' },
    {
      status: 404,
      headers: buildAgenticDiscoveryHeaders('/.well-known/mcp.json', {
        'X-Robots-Tag': 'noindex, noarchive',
      }),
    }
  );
}

/**
 * Serves the open, unauthenticated Streamable HTTP MCP manifest (`/.well-known/mcp.json`
 * and `/.well-known/mcp`) pointing to the multi-tenant read-only `/api/mcp` endpoint.
 *
 * Architectural separation for Ogabassey: `https://mcp.ogabassey.com/mcp` enforces
 * GCP mTLS client verification at nginx exclusively for ChatGPT Apps and returns 403
 * to open MCP clients. ChatGPT Apps continue to use `/.well-known/mcp/server-card.json`
 * (unchanged, cart-capable 10-tool card), while open MCP clients discovering
 * `/.well-known/mcp.json` connect directly to `${baseUrl}/api/mcp`.
 */
export async function createPublicMcpManifestResponse(
  request?: Request
): Promise<NextResponse> {
  if (!request) {
    return buildMcpUnavailableResponse();
  }

  const resolved = await resolveStorefrontAgentMerchant(request);
  const blocked = buildStorefrontAgentDiscoveryGateResponse(resolved, {
    contentType: 'application/json',
  });
  if (blocked) {
    return withDiscoveryRateLimitHeaders(blocked, '/.well-known/mcp.json');
  }

  if (!resolved.isStorefrontHost || !resolved.merchant) {
    return buildMcpUnavailableResponse();
  }

  const { merchant, hostname, isOgabasseyHost } = resolved;
  const storeName = resolveStorefrontAgentDisplayName({
    merchant,
    hostname,
    fallback: 'Storefront',
  });
  const baseUrl = buildRequestBaseUrl(request);
  const protocolNote = `Requires MCP-Protocol-Version (${SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS.join(' or ')}) on all requests after initialize.`;
  const description = isOgabasseyHost
    ? `Read-only public catalog, category, and policy MCP server for ${storeName}. ${protocolNote} For the mTLS-authenticated ChatGPT App with guest cart tools, see ${baseUrl}/.well-known/mcp/server-card.json.`
    : `Read-only public catalog, category, and policy MCP server for ${storeName}. ${protocolNote}`;

  return NextResponse.json(
    {
      $schema:
        'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
      version: '1.0',
      protocolVersion: PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION,
      serverInfo: {
        name: `${merchant.slug}-store`,
        title: `${storeName} MCP Server`,
        version: '1.0.0',
      },
      description,
      transport: {
        type: 'streamable-http',
        endpoint: `${baseUrl}/api/mcp`,
      },
      authentication: {
        required: false,
      },
      capabilities: {
        tools: true,
        resources: false,
        prompts: false,
      },
      tools: PUBLIC_STOREFRONT_MCP_TOOLS,
    },
    {
      headers: buildAgenticDiscoveryHeaders(
        '/.well-known/mcp.json',
        isOgabasseyHost
          ? {
              Link: `<${baseUrl}/.well-known/mcp/server-card.json>; rel="alternate"; type="application/json"`,
            }
          : {}
      ),
    }
  );
}
