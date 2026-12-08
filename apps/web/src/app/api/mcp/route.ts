import { NextResponse } from 'next/server';
import {
  acceptsMcpStreamableHttp,
  buildMcpResponseHeaders,
  MCP_ALLOWED_METHODS,
  mcpJsonRpcError,
  mcpJsonRpcResult,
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
  publicMcpInitializeParamsSchema,
  publicMcpJsonRpcRequestSchema,
  publicMcpToolCallParamsSchema,
} from '@/schemas/public-mcp-request';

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
    return mcpJsonRpcError(
      null,
      -32700,
      'Parse error: invalid JSON',
      400,
      baseHeaders
    );
  }

  const parsedRequest = publicMcpJsonRpcRequestSchema.safeParse(rawBody);
  if (!parsedRequest.success) {
    return mcpJsonRpcError(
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
      return mcpJsonRpcError(
        id ?? null,
        -32600,
        `Unsupported MCP-Protocol-Version header "${protocolHeader.requested}". Supported versions: ${SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS.join(', ')}`,
        400,
        baseHeaders
      );
    }
  }

  const isNotification = method.startsWith('notifications/');
  if (isNotification) {
    if (id !== undefined) {
      return mcpJsonRpcError(
        id,
        -32600,
        'Invalid Request: notifications must not include an id',
        400,
        baseHeaders
      );
    }
    return new NextResponse(null, { status: 202, headers: baseHeaders });
  }

  if (id === undefined) {
    return mcpJsonRpcError(
      null,
      -32600,
      'Invalid Request: request id is required for non-notification methods',
      400,
      baseHeaders
    );
  }

  const { merchant, hostname } = resolved;
  const storeName = resolveStorefrontAgentDisplayName({
    merchant,
    hostname,
    fallback: 'Storefront',
  });

  if (method === 'initialize') {
    const parsedInit = publicMcpInitializeParamsSchema.safeParse(params ?? {});
    if (!parsedInit.success) {
      return mcpJsonRpcError(
        id,
        -32602,
        'Invalid params: malformed initialize parameters',
        200,
        baseHeaders
      );
    }
    return mcpJsonRpcResult(
      id,
      {
        protocolVersion: PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: {
          name: `${merchant.slug}-store`,
          title: `${storeName} MCP Server`,
          version: '1.0.0',
        },
        instructions: `Read-only public catalog, category, and policy tools for ${storeName} (${baseUrl}).`,
      },
      baseHeaders
    );
  }

  if (method === 'ping') {
    return mcpJsonRpcResult(id, {}, baseHeaders);
  }

  if (method === 'tools/list') {
    return mcpJsonRpcResult(
      id,
      { tools: PUBLIC_STOREFRONT_MCP_TOOLS },
      baseHeaders
    );
  }

  if (method === 'tools/call') {
    const parsedCall = publicMcpToolCallParamsSchema.safeParse(params ?? {});
    if (!parsedCall.success) {
      return mcpJsonRpcError(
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
      return mcpJsonRpcError(
        id,
        -32603,
        'Internal error while executing MCP tool',
        500,
        baseHeaders
      );
    }
    if (!outcome.ok) {
      return mcpJsonRpcError(id, -32602, outcome.error, 200, baseHeaders);
    }

    return mcpJsonRpcResult(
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

  return mcpJsonRpcError(
    id,
    -32601,
    `Method not found: ${method}`,
    200,
    baseHeaders
  );
}
