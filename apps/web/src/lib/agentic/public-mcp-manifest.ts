import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import { buildAgenticDiscoveryHeaders } from '@/lib/agentic/agentic-response-headers';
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
    inputSchema: z.toJSONSchema(publicMcpSearchProductsArgsSchema, {
      target: 'draft-7',
      io: 'input',
    }),
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
  },
  {
    name: 'get_product',
    title: 'Get Product Details',
    description:
      'Fetch live pricing, availability, conditions, and canonical URL for one active storefront product by product_id or slug.',
    inputSchema: z.toJSONSchema(publicMcpGetProductArgsSchema, {
      target: 'draft-7',
      io: 'input',
    }),
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
  },
  {
    name: 'browse_categories',
    title: 'Browse Store Categories',
    description:
      'List active product categories and their canonical storefront URLs.',
    inputSchema: z.toJSONSchema(publicMcpBrowseCategoriesArgsSchema, {
      target: 'draft-7',
      io: 'input',
    }),
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
  },
  {
    name: 'get_store_info',
    title: 'Get Store Information',
    description:
      'Return public store description, support contact channels, shipping, returns, warranty summaries, and policy URLs.',
    inputSchema: z.toJSONSchema(publicMcpGetStoreInfoArgsSchema, {
      target: 'draft-7',
      io: 'input',
    }),
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
  },
] as const;

function buildMcpUnavailableResponse(): NextResponse {
  return NextResponse.json(
    { error: 'MCP discovery is only available on published storefront hosts' },
    {
      status: 404,
      headers: {
        ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
        'X-Robots-Tag': 'noindex, noarchive',
      },
    }
  );
}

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
    return blocked;
  }

  if (!resolved.isStorefrontHost || !resolved.merchant) {
    return buildMcpUnavailableResponse();
  }

  const { merchant, hostname } = resolved;
  const storeName = resolveStorefrontAgentDisplayName({
    merchant,
    hostname,
    fallback: 'Storefront',
  });
  const baseUrl = buildRequestBaseUrl(request);

  return NextResponse.json(
    {
      $schema:
        'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
      version: '1.0',
      protocolVersion: PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION,
      serverInfo: {
        name: `${merchant.slug}-store`,
        title: `${storeName} Store MCP Server`,
        version: '1.0.0',
      },
      description: `Read-only public catalog, category, and policy MCP server for ${storeName}.`,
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
      headers: buildAgenticDiscoveryHeaders('/.well-known/mcp.json'),
    }
  );
}
