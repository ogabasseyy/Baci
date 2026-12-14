import { NextResponse } from 'next/server';
import { BACI_MCP_SERVER_URL } from '@/config/agent-readiness';
import { PUBLIC_MCP_TOOLS } from '@/config/mcp-server-card-tools';
import {
  buildAgenticDiscoveryHeaders,
  withDiscoveryRateLimitHeaders,
} from '@/lib/agentic/agentic-response-headers';
import { resolveStorefrontAgentMerchant } from '@/lib/agentic/resolve-storefront-agent-merchant';
import { buildStorefrontAgentDiscoveryGateResponse } from '@/lib/agentic/storefront-agent-discovery-response';

function buildMcpUnavailableResponse(): NextResponse {
  return NextResponse.json(
    { error: 'MCP discovery is not enabled for this storefront' },
    {
      status: 404,
      headers: buildAgenticDiscoveryHeaders(
        '/.well-known/mcp/server-card.json',
        {
          'X-Robots-Tag': 'noindex, noarchive',
        }
      ),
    }
  );
}

export async function createMcpServerCardResponse(
  request?: Request
): Promise<NextResponse> {
  if (!request) {
    return buildMcpUnavailableResponse();
  }

  const resolved = await resolveStorefrontAgentMerchant(request);

  const { isOgabasseyHost } = resolved;
  const blocked = buildStorefrontAgentDiscoveryGateResponse(resolved, {
    contentType: 'application/json',
  });
  if (blocked) {
    return withDiscoveryRateLimitHeaders(
      blocked,
      '/.well-known/mcp/server-card.json'
    );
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
      name: 'com.ogabassey/store',
      version: '1.0',
      protocolVersion: '2025-06-18',
      serverInfo: {
        name: 'ogabassey-store',
        title: 'Ogabassey Store MCP Server',
        version: '1.0.0',
      },
      description:
        'Search products, inspect variants, add items to cart, confirm delivery-fee information, browse categories, and get store information for Ogabassey.',
      url: BACI_MCP_SERVER_URL,
      remotes: [
        {
          type: 'streamable-http',
          url: BACI_MCP_SERVER_URL,
        },
      ],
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
      headers: buildAgenticDiscoveryHeaders(
        '/.well-known/mcp/server-card.json'
      ),
    }
  );
}
