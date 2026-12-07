import { NextResponse } from 'next/server';
import {
  AGENT_READINESS_CACHE_CONTROL,
  BACI_MCP_SERVER_URL,
} from '@/config/agent-readiness';
import {
  buildPublicMcpTools,
  PUBLIC_MCP_TOOLS,
} from '@/config/mcp-server-card-tools';
import {
  resolveStorefrontAgentDisplayName,
  resolveStorefrontAgentMerchant,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import {
  buildAgentDiscoveryDisabledResponse,
  isStorefrontAgentDiscoveryAllowed,
} from '@/lib/storefront-brand-settings';

function toServerIdentifier(slug?: string | null): string {
  const normalized = slug
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalized ? `${normalized}-store` : 'baci-storefront';
}

export async function createMcpServerCardResponse(
  request?: Request
): Promise<NextResponse> {
  const resolved = request
    ? await resolveStorefrontAgentMerchant(request)
    : { hostname: 'ogabassey.com', isOgabasseyHost: true, merchant: null };

  const { merchant, hostname, isOgabasseyHost } = resolved;
  if (merchant && !isStorefrontAgentDiscoveryAllowed(merchant)) {
    return buildAgentDiscoveryDisabledResponse();
  }
  const storeName = resolveStorefrontAgentDisplayName({
    merchant,
    hostname,
    fallback: 'Storefront',
  });
  const serverName = isOgabasseyHost
    ? 'ogabassey-store'
    : toServerIdentifier(merchant?.slug);
  const serverTitle = isOgabasseyHost
    ? 'Ogabassey Store MCP Server'
    : merchant?.business_name?.trim()
      ? `${storeName} Store MCP Server`
      : 'Storefront MCP Server';
  const description = isOgabasseyHost
    ? 'Search products, inspect variants, add items to cart, confirm delivery-fee information, browse categories, and get store information for Ogabassey.'
    : merchant?.business_name?.trim()
      ? `Search products, inspect variants, add items to cart, confirm delivery-fee information, browse categories, and get store information for ${storeName}.`
      : 'Search products, inspect variants, add items to cart, confirm delivery-fee information, browse categories, and get store information for this storefront.';

  const tools = isOgabasseyHost
    ? PUBLIC_MCP_TOOLS
    : buildPublicMcpTools({
        isOgabassey: false,
        storeName: merchant?.business_name?.trim() || undefined,
      });

  return NextResponse.json(
    {
      $schema:
        'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
      version: '1.0',
      protocolVersion: '2025-06-18',
      serverInfo: {
        name: serverName,
        title: serverTitle,
        version: '1.0.0',
      },
      description,
      transport: {
        type: 'streamable-http',
        endpoint: BACI_MCP_SERVER_URL,
      },
      authentication: {
        required: false,
      },
      capabilities: {
        tools: true,
        resources: false,
        prompts: false,
      },
      tools,
    },
    {
      headers: {
        'Cache-Control': AGENT_READINESS_CACHE_CONTROL,
        'Vercel-CDN-Cache-Control': 'no-store',
      },
    }
  );
}
