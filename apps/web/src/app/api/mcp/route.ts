import { NextResponse } from 'next/server';
import {
  acceptsMcpStreamableHttp,
  buildMcpResponseHeaders,
  MCP_ALLOWED_METHODS,
  PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION,
  SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS,
  validateMcpOrigin,
  validateMcpProtocolHeader,
} from '@/lib/agentic/public-mcp-http';
import { PUBLIC_STOREFRONT_MCP_TOOLS } from '@/lib/agentic/public-mcp-manifest';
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

function jsonRpcResult(
  id: PublicMcpJsonRpcId,
  result: Record<string, unknown>,
  headers: Record<string, string>
): NextResponse {
  return NextResponse.json(
    { jsonrpc: '2.0', id, result },
    { status: 200, headers }
  );
}

function jsonRpcError(
  id: PublicMcpJsonRpcId,
  code: number,
  message: string,
  status: number,
  headers: Record<string, string>
): NextResponse {
  return NextResponse.json(
    { jsonrpc: '2.0', id, error: { code, message } },
    { status, headers }
  );
}

export function OPTIONS(request: Request): NextResponse {
  const baseUrl = buildRequestBaseUrl(request);
  const originCheck = validateMcpOrigin(request, baseUrl);
  if (!originCheck.ok) {
    return NextResponse.json(
      { error: 'Forbidden: untrusted Origin header' },
      { status: 403, headers: buildMcpResponseHeaders() }
    );
  }
  return new NextResponse(null, {
    status: 204,
    headers: buildMcpResponseHeaders({
      allowedOrigin: originCheck.allowedOrigin,
    }),
  });
}

export function GET(request: Request): NextResponse {
  const baseUrl = buildRequestBaseUrl(request);
  const originCheck = validateMcpOrigin(request, baseUrl);
  if (!originCheck.ok) {
    return NextResponse.json(
      { error: 'Forbidden: untrusted Origin header' },
      { status: 403, headers: buildMcpResponseHeaders() }
    );
  }
  return NextResponse.json(
    { error: 'Method Not Allowed. Send JSON-RPC 2.0 requests via POST.' },
    {
      status: 405,
      headers: buildMcpResponseHeaders({
        allowedOrigin: originCheck.allowedOrigin,
        extra: { Allow: MCP_ALLOWED_METHODS },
      }),
    }
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  const baseUrl = buildRequestBaseUrl(request);
  const originCheck = validateMcpOrigin(request, baseUrl);
  if (!originCheck.ok) {
    return NextResponse.json(
      { error: 'Forbidden: untrusted Origin header' },
      { status: 403, headers: buildMcpResponseHeaders() }
    );
  }

  const baseHeaders = buildMcpResponseHeaders({
    allowedOrigin: originCheck.allowedOrigin,
  });

  if (!acceptsMcpStreamableHttp(request)) {
    return NextResponse.json(
      {
        error:
          'Not Acceptable: Accept header must include both application/json and text/event-stream',
      },
      { status: 406, headers: baseHeaders }
    );
  }

  const resolved = await resolveStorefrontAgentMerchant(request);
  const blocked = buildStorefrontAgentDiscoveryGateResponse(resolved, {
    contentType: 'application/json',
  });
  if (blocked) {
    for (const [key, value] of Object.entries(baseHeaders)) {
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
        headers: buildMcpResponseHeaders({
          allowedOrigin: originCheck.allowedOrigin,
          extra: { 'X-Robots-Tag': 'noindex, noarchive' },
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
      baseHeaders
    );
  }

  const parsedRequest = publicMcpJsonRpcRequestSchema.safeParse(rawBody);
  if (!parsedRequest.success) {
    return jsonRpcError(
      null,
      -32600,
      'Invalid Request: expected JSON-RPC 2.0 object',
      400,
      baseHeaders
    );
  }

  const { id, method, params } = parsedRequest.data;
  if (method !== 'initialize') {
    const protocolHeader = validateMcpProtocolHeader(request);
    if (!protocolHeader.ok) {
      return jsonRpcError(
        id ?? null,
        -32600,
        `Unsupported MCP-Protocol-Version header "${protocolHeader.requested}". Supported versions: ${SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS.join(', ')}`,
        400,
        baseHeaders
      );
    }
  }

  const isNotification =
    id === undefined || method.startsWith('notifications/');
  if (isNotification) {
    return new NextResponse(null, { status: 202, headers: baseHeaders });
  }

  const { merchant, hostname } = resolved;
  const storeName = resolveStorefrontAgentDisplayName({
    merchant,
    hostname,
    fallback: 'Storefront',
  });

  if (method === 'initialize') {
    publicMcpInitializeParamsSchema.safeParse(params ?? {});
    return jsonRpcResult(
      id,
      {
        protocolVersion: PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: {
          name: `${merchant.slug}-store`,
          title: `${storeName} Store MCP Server`,
          version: '1.0.0',
        },
        instructions: `Read-only public catalog, category, and policy tools for ${storeName} (${baseUrl}).`,
      },
      baseHeaders
    );
  }

  if (method === 'ping') {
    return jsonRpcResult(id, {}, baseHeaders);
  }

  if (method === 'tools/list') {
    return jsonRpcResult(
      id,
      { tools: PUBLIC_STOREFRONT_MCP_TOOLS },
      baseHeaders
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
        baseHeaders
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
        baseHeaders
      );
    }
    if (!outcome.ok) {
      return jsonRpcError(id, -32602, outcome.error, 200, baseHeaders);
    }

    return jsonRpcResult(
      id,
      {
        content: [
          { type: 'text', text: JSON.stringify(outcome.result.payload) },
        ],
        structuredContent: outcome.result.payload,
        ...(outcome.result.isError ? { isError: true } : {}),
      },
      baseHeaders
    );
  }

  return jsonRpcError(
    id,
    -32601,
    `Method not found: ${method}`,
    200,
    baseHeaders
  );
}
