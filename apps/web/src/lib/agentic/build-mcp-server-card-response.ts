import { NextResponse } from 'next/server';
import { BACI_MCP_SERVER_URL } from '@/config/agent-readiness';
import { PUBLIC_MCP_TOOLS } from '@/config/mcp-server-card-tools';
import {
  buildAgenticDiscoveryHeaders,
  withDiscoveryRateLimitHeaders,
} from '@/lib/agentic/agentic-response-headers';
import { resolveStorefrontAgentMerchant } from '@/lib/agentic/resolve-storefront-agent-merchant';
import { buildStorefrontAgentDiscoveryGateResponse } from '@/lib/agentic/storefront-agent-discovery-response';

interface McpServerCardIcon {
  src: string;
  mimeType?: string;
  sizes?: string[];
}

function normalizeHttpsIconUrl(
  value: string | null | undefined
): string | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function inferImageMimeType(url: string): string | undefined {
  const pathname = new URL(url).pathname.toLowerCase();
  if (pathname.endsWith('.png')) return 'image/png';
  if (pathname.endsWith('.svg')) return 'image/svg+xml';
  if (pathname.endsWith('.webp')) return 'image/webp';
  if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  return undefined;
}

function buildMerchantMcpIcons(
  merchant: {
    favicon_apple_touch_url?: string | null;
    favicon_png_32_url?: string | null;
    favicon_svg_url?: string | null;
    logo_url?: string | null;
  } | null
): McpServerCardIcon[] {
  if (!merchant) {
    return [];
  }

  const candidates: Array<{
    url?: string | null;
    defaultMimeType?: string;
    sizes?: string[];
  }> = [
    {
      url: merchant.favicon_apple_touch_url,
      defaultMimeType: 'image/png',
      sizes: ['180x180'],
    },
    {
      url: merchant.logo_url,
    },
    {
      url: merchant.favicon_png_32_url,
      defaultMimeType: 'image/png',
      sizes: ['32x32'],
    },
    {
      url: merchant.favicon_svg_url,
      defaultMimeType: 'image/svg+xml',
      sizes: ['any'],
    },
  ];

  const seen = new Set<string>();
  const icons: McpServerCardIcon[] = [];

  for (const candidate of candidates) {
    const normalized = normalizeHttpsIconUrl(candidate.url);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);

    const mimeType =
      inferImageMimeType(normalized) ?? candidate.defaultMimeType;
    icons.push({
      src: normalized,
      ...(mimeType ? { mimeType } : {}),
      ...(candidate.sizes ? { sizes: candidate.sizes } : {}),
    });
  }

  return icons;
}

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

  const icons = buildMerchantMcpIcons(resolved.merchant);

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
      ...(icons.length > 0 ? { icon: icons[0].src, icons } : {}),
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
