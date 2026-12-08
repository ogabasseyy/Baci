import { NextResponse } from 'next/server';
import {
  acceptsMcpStreamableHttp,
  buildMcpResponseHeaders,
  hasMcpJsonContentType,
  isSupportedMcpProtocolVersion,
  MCP_ALLOWED_METHODS,
  mcpJsonRpcError,
  mcpJsonRpcResult,
  PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION,
  resolvePublicMcpAccess,
  SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS,
  validateMcpProtocolHeader,
} from '@/lib/agentic/public-mcp-http';
import { PUBLIC_STOREFRONT_MCP_TOOLS } from '@/lib/agentic/public-mcp-manifest';
import { executePublicStorefrontMcpTool } from '@/lib/agentic/public-mcp-tools';
import { resolveStorefrontAgentDisplayName } from '@/lib/agentic/resolve-storefront-agent-merchant';
import { createAnonClient } from '@/lib/supabase/anon';
import {
  publicMcpInitializeParamsSchema,
  publicMcpJsonRpcRequestSchema,
  publicMcpToolCallParamsSchema,
} from '@/schemas/public-mcp-request';

export async function OPTIONS(request: Request): Promise<NextResponse> {
  const access = await resolvePublicMcpAccess(request);
  if (!access.ok) {
    return access.response;
  }
  return new NextResponse(null, {
    status: 204,
    headers: access.baseHeaders,
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  const access = await resolvePublicMcpAccess(request);
  if (!access.ok) {
    return access.response;
  }
  return NextResponse.json(
    { error: 'Method Not Allowed. Send JSON-RPC 2.0 requests via POST.' },
    {
      status: 405,
      headers: buildMcpResponseHeaders({
        allowedOrigin: access.allowedOrigin,
        extra: { Allow: MCP_ALLOWED_METHODS },
      }),
    }
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  const access = await resolvePublicMcpAccess(request);
  if (!access.ok) {
    return access.response;
  }
  const { baseUrl, baseHeaders, merchant, hostname } = access;

  if (!acceptsMcpStreamableHttp(request)) {
    return NextResponse.json(
      {
        error:
          'Not Acceptable: Accept header must include both application/json and text/event-stream',
      },
      { status: 406, headers: baseHeaders }
    );
  }

  if (!hasMcpJsonContentType(request)) {
    return NextResponse.json(
      {
        error:
          'Unsupported Media Type: Content-Type header must be application/json',
      },
      { status: 415, headers: baseHeaders }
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
  const isNotification = method.startsWith('notifications/');
  let responseHeaders = baseHeaders;
  if (method !== 'initialize') {
    const protocolHeader = validateMcpProtocolHeader(request);
    if (!protocolHeader.ok) {
      if (isNotification && id === undefined) {
        return new NextResponse(null, { status: 400, headers: baseHeaders });
      }
      return mcpJsonRpcError(
        id ?? null,
        -32600,
        `Unsupported MCP-Protocol-Version "${protocolHeader.requested}". Supported versions: ${SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS.join(', ')}`,
        400,
        baseHeaders
      );
    }
    responseHeaders = buildMcpResponseHeaders({
      allowedOrigin: access.allowedOrigin,
      protocolVersion: protocolHeader.protocolVersion,
    });
  }

  if (isNotification) {
    if (id !== undefined) {
      return mcpJsonRpcError(
        id,
        -32600,
        'Invalid Request: notifications must not include an id',
        400,
        responseHeaders
      );
    }
    return new NextResponse(null, { status: 202, headers: responseHeaders });
  }

  if (id === undefined) {
    return mcpJsonRpcError(
      null,
      -32600,
      'Invalid Request: request id is required for non-notification methods',
      400,
      responseHeaders
    );
  }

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
    const negotiatedVersion = isSupportedMcpProtocolVersion(
      parsedInit.data.protocolVersion
    )
      ? parsedInit.data.protocolVersion
      : PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION;
    const initHeaders = buildMcpResponseHeaders({
      allowedOrigin: access.allowedOrigin,
      protocolVersion: negotiatedVersion,
    });
    return mcpJsonRpcResult(
      id,
      {
        protocolVersion: negotiatedVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: {
          name: `${merchant.slug}-store`,
          title: `${storeName} MCP Server`,
          version: '1.0.0',
        },
        instructions: `Read-only public catalog, category, and policy tools for ${storeName} (${baseUrl}).`,
      },
      initHeaders
    );
  }

  if (method === 'ping') {
    return mcpJsonRpcResult(id, {}, responseHeaders);
  }

  if (method === 'tools/list') {
    return mcpJsonRpcResult(
      id,
      { tools: PUBLIC_STOREFRONT_MCP_TOOLS },
      responseHeaders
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
        responseHeaders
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
        responseHeaders
      );
    }
    if (!outcome.ok) {
      return mcpJsonRpcError(id, -32602, outcome.error, 200, responseHeaders);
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
      responseHeaders
    );
  }

  return mcpJsonRpcError(
    id,
    -32601,
    `Method not found: ${method}`,
    200,
    responseHeaders
  );
}
