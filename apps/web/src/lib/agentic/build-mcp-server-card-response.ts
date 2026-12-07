import { NextResponse } from 'next/server';
import { BACI_MCP_SERVER_URL } from '@/config/agent-readiness';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import { PUBLIC_MCP_TOOLS } from '@/config/mcp-server-card-tools';
import { resolveStorefrontAgentMerchant } from '@/lib/agentic/resolve-storefront-agent-merchant';
import {
  buildAgentDiscoveryDisabledResponse,
  shouldBlockStorefrontAgentDiscovery,
} from '@/lib/storefront-brand-settings';

function buildMcpUnavailableResponse(): NextResponse {
  return NextResponse.json(
    { error: 'MCP discovery is not enabled for this storefront' },
    {
      status: 404,
      headers: {
        ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
        'X-Robots-Tag': 'noindex, noarchive',
      },
    }
  );
}

export async function createMcpServerCardResponse(
  request?: Request
): Promise<NextResponse> {
  const resolved = request
    ? await resolveStorefrontAgentMerchant(request)
    : {
        hostname: 'ogabassey.com',
        isOgabasseyHost: true,
        isStorefrontHost: false,
        lookupFailed: false,
        merchant: null,
      };

  const { isOgabasseyHost } = resolved;
  if (shouldBlockStorefrontAgentDiscovery(resolved)) {
    return buildAgentDiscoveryDisabledResponse({
      contentType: 'application/json',
    });
  }

  // The hosted MCP server runtime (`apps/web/mcp-server/server.ts`) currently
  // binds exclusively to the Ogabassey tenant and registers Ogabassey-scoped
  // tool names. Withhold MCP discovery on non-Ogabassey hosts until the MCP
  // runtime supports dynamic per-tenant scoping.
  if (!isOgabasseyHost) {
    return buildMcpUnavailableResponse();
  }

  return NextResponse.json(
    {
      $schema:
        'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
      version: '1.0',
      protocolVersion: '2025-06-18',
      serverInfo: {
        name: 'ogabassey-store',
        title: 'Ogabassey Store MCP Server',
        version: '1.0.0',
      },
      description:
        'Search products, inspect variants, add items to cart, confirm delivery-fee information, browse categories, and get store information for Ogabassey.',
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
      tools: PUBLIC_MCP_TOOLS,
    },
    {
      headers: {
        ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
      },
    }
  );
}
