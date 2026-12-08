import { NextResponse } from 'next/server';
import { buildAgenticDiscoveryHeaders } from '@/lib/agentic/agentic-response-headers';
import {
  PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION,
  PUBLIC_STOREFRONT_MCP_TOOLS,
  SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS,
} from '@/lib/agentic/public-mcp-manifest';
import { executePublicStorefrontMcpTool } from '@/lib/agentic/public-mcp-tools';
import {
  resolveStorefrontAgentDisplayName,
  resolveStorefrontAgentMerchant,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import { buildStorefrontAgentDiscoveryGateResponse } from '@/lib/agentic/storefront-agent-discovery-response';
import { buildRequestBaseUrl } from '@/lib/storefront-host';
import { createAnonClient } from '@/lib/supabase/anon';
import {
  type PublicMcpJsonRpcId,
  publicMcpInitializeParamsSchema,
  publicMcpJsonRpcRequestSchema,
  publicMcpToolCallParamsSchema,
} from '@/schemas/public-mcp-request';

const MCP_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Expose-Headers':
    'Mcp-Protocol-Version, RateLimit-Limit, RateLimit-Policy',
} as const;

const SUPPORTED_PROTOCOL_SET = new Set<string>(
  SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS
);

function buildMcpResponseHeaders(
  protocolVersion = PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION,
  extra: Record<string, string> = {}
): Record<string, string> {
  return buildAgenticDiscoveryHeaders('/api/mcp', {
    ...MCP_CORS_HEADERS,
    'Mcp-Protocol-Version': protocolVersion,
    ...extra,
  });
}

function negotiateProtocolVersion(requested?: string | null): string {
  const trimmed = requested?.trim();
  if (trimmed && SUPPORTED_PROTOCOL_SET.has(trimmed)) {
    return trimmed;
  }
  return PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION;
}

function jsonRpcResult(
  id: PublicMcpJsonRpcId,
  result: Record<string, unknown>,
  protocolVersion: string
): NextResponse {
  return NextResponse.json(
    { jsonrpc: '2.0', id, result },
    { status: 200, headers: buildMcpResponseHeaders(protocolVersion) }
  );
}

function jsonRpcError(
  id: PublicMcpJsonRpcId,
  code: number,
  message: string,
  status: number,
  protocolVersion: string
): NextResponse {
  return NextResponse.json(
    { jsonrpc: '2.0', id, error: { code, message } },
    { status, headers: buildMcpResponseHeaders(protocolVersion) }
  );
}

export function OPTIONS(): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: buildMcpResponseHeaders(),
  });
}

export function GET(): NextResponse {
  return NextResponse.json(
    { error: 'Method Not Allowed. Send JSON-RPC 2.0 requests via POST.' },
    {
      status: 405,
      headers: buildMcpResponseHeaders(PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION, {
        Allow: 'POST, OPTIONS',
      }),
    }
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  const headerProtocol = negotiateProtocolVersion(
    request.headers.get('mcp-protocol-version')
  );
  const resolved = await resolveStorefrontAgentMerchant(request);
  const blocked = buildStorefrontAgentDiscoveryGateResponse(resolved, {
    contentType: 'application/json',
  });
  if (blocked) {
    for (const [key, value] of Object.entries(
      buildMcpResponseHeaders(headerProtocol)
    )) {
      if (!blocked.headers.has(key)) {
        blocked.headers.set(key, value);
      }
    }
    return blocked;
  }

  if (!resolved.isStorefrontHost || !resolved.merchant) {
    return NextResponse.json(
      { error: 'MCP endpoint is only available on published storefront hosts' },
      {
        status: 404,
        headers: buildMcpResponseHeaders(headerProtocol, {
          'X-Robots-Tag': 'noindex, noarchive',
        }),
      }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonRpcError(
      null,
      -32700,
      'Parse error: invalid JSON',
      400,
      headerProtocol
    );
  }

  const parsedRequest = publicMcpJsonRpcRequestSchema.safeParse(rawBody);
  if (!parsedRequest.success) {
    return jsonRpcError(
      null,
      -32600,
      'Invalid Request: expected JSON-RPC 2.0 object',
      400,
      headerProtocol
    );
  }

  const { id, method, params } = parsedRequest.data;
  const isNotification =
    id === undefined || method.startsWith('notifications/');
  if (isNotification) {
    return new NextResponse(null, {
      status: 202,
      headers: buildMcpResponseHeaders(headerProtocol),
    });
  }

  const { merchant, hostname } = resolved;
  const storeName = resolveStorefrontAgentDisplayName({
    merchant,
    hostname,
    fallback: 'Storefront',
  });
  const baseUrl = buildRequestBaseUrl(request);

  if (method === 'initialize') {
    const parsedInit = publicMcpInitializeParamsSchema.safeParse(params ?? {});
    const negotiated = negotiateProtocolVersion(
      parsedInit.success ? parsedInit.data.protocolVersion : headerProtocol
    );
    return jsonRpcResult(
      id,
      {
        protocolVersion: negotiated,
        capabilities: { tools: { listChanged: false } },
        serverInfo: {
          name: `${merchant.slug}-store`,
          title: `${storeName} Store MCP Server`,
          version: '1.0.0',
        },
        instructions: `Read-only public catalog, category, and policy tools for ${storeName} (${baseUrl}).`,
      },
      negotiated
    );
  }

  if (method === 'ping') {
    return jsonRpcResult(id, {}, headerProtocol);
  }

  if (method === 'tools/list') {
    return jsonRpcResult(
      id,
      { tools: PUBLIC_STOREFRONT_MCP_TOOLS },
      headerProtocol
    );
  }

  if (method === 'tools/call') {
    const parsedCall = publicMcpToolCallParamsSchema.safeParse(params ?? {});
    if (!parsedCall.success) {
      return jsonRpcError(
        id,
        -32602,
        'Invalid params: unsupported tool name or malformed arguments',
        200,
        headerProtocol
      );
    }

    let outcome: Awaited<ReturnType<typeof executePublicStorefrontMcpTool>>;
    try {
      outcome = await executePublicStorefrontMcpTool({
        args: parsedCall.data.arguments ?? {},
        baseUrl,
        merchant,
        supabase: createAnonClient(),
        toolName: parsedCall.data.name,
      });
    } catch {
      return jsonRpcError(
        id,
        -32603,
        'Internal error while executing MCP tool',
        500,
        headerProtocol
      );
    }
    if (!outcome.ok) {
      return jsonRpcError(id, -32602, outcome.error, 200, headerProtocol);
    }

    return jsonRpcResult(
      id,
      {
        content: [
          {
            type: 'text',
            text: JSON.stringify(outcome.result.payload),
          },
        ],
        structuredContent: outcome.result.payload,
        ...(outcome.result.isError ? { isError: true } : {}),
      },
      headerProtocol
    );
  }

  return jsonRpcError(
    id,
    -32601,
    `Method not found: ${method}`,
    200,
    headerProtocol
  );
}
