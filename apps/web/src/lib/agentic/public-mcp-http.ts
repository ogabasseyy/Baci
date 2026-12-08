import { NextResponse } from 'next/server';
import { buildAgenticDiscoveryHeaders } from '@/lib/agentic/agentic-response-headers';
import { resolveStorefrontAgentMerchant } from '@/lib/agentic/resolve-storefront-agent-merchant';
import { buildStorefrontAgentDiscoveryGateResponse } from '@/lib/agentic/storefront-agent-discovery-response';
import type { CachedMerchant } from '@/lib/cached-data';
import { buildRequestBaseUrl } from '@/lib/storefront-host';
import type { PublicMcpJsonRpcId } from '@/schemas/public-mcp-request';

export const PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION = '2025-11-25';
export const SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS = [
  PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION,
  '2025-06-18',
] as const;

const SUPPORTED_PROTOCOL_SET = new Set<string>(
  SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS
);

export const MCP_ALLOWED_METHODS = 'POST, OPTIONS';
export const MCP_ALLOWED_HEADERS =
  'Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id';
export const MCP_EXPOSED_HEADERS =
  'MCP-Protocol-Version, RateLimit-Limit, RateLimit-Policy';

export type McpOriginValidationResult =
  | { ok: true; allowedOrigin: string | null }
  | { ok: false };

/**
 * Validates the incoming `Origin` header per the MCP 2025-06-18 Streamable
 * HTTP security guidance (DNS rebinding protection). Server-to-server MCP
 * clients without an `Origin` header pass with `allowedOrigin: null`; browser
 * requests carrying an `Origin` header must exactly match the storefront's
 * authoritative origin.
 */
export function validateMcpOrigin(
  request: Request,
  expectedBaseUrl: string
): McpOriginValidationResult {
  const rawOrigin = request.headers.get('origin')?.trim();
  if (!rawOrigin) {
    return { ok: true, allowedOrigin: null };
  }

  try {
    const incomingOrigin = new URL(rawOrigin).origin;
    const expectedOrigin = new URL(expectedBaseUrl).origin;
    if (incomingOrigin === expectedOrigin) {
      return { ok: true, allowedOrigin: incomingOrigin };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

/**
 * Checks that the client's `Accept` header lists both `application/json` and
 * `text/event-stream` with non-zero quality weights, as required by MCP
 * 2025-06-18 Streamable HTTP POST.
 */
export function acceptsMcpStreamableHttp(request: Request): boolean {
  const rawAccept = request.headers.get('accept');
  if (!rawAccept) {
    return false;
  }

  let acceptsJson = false;
  let acceptsEventStream = false;

  for (const part of rawAccept.split(',')) {
    const [rawType, ...params] = part.trim().toLowerCase().split(';');
    const mediaType = rawType?.trim();
    if (!mediaType) continue;

    let rejectedByQuality = false;
    for (const param of params) {
      const [key, value] = param.split('=').map((item) => item.trim());
      if (key === 'q') {
        const parsedQ = Number(value);
        if (!Number.isFinite(parsedQ) || parsedQ <= 0) {
          rejectedByQuality = true;
        }
      }
    }
    if (rejectedByQuality) continue;

    if (mediaType === 'application/json') {
      acceptsJson = true;
    } else if (mediaType === 'text/event-stream') {
      acceptsEventStream = true;
    }
  }

  return acceptsJson && acceptsEventStream;
}

export function hasMcpJsonContentType(request: Request): boolean {
  const raw = request.headers.get('content-type');
  if (!raw) return false;
  const mediaType = raw.split(';', 1)[0]?.trim().toLowerCase();
  return mediaType === 'application/json';
}

export function isSupportedMcpProtocolVersion(
  version?: string | null
): boolean {
  const trimmed = version?.trim();
  return Boolean(trimmed && SUPPORTED_PROTOCOL_SET.has(trimmed));
}

export const MCP_MISSING_HEADER_ASSUMED_PROTOCOL_VERSION = '2025-03-26';

/**
 * Validates `MCP-Protocol-Version` on non-`initialize` Streamable HTTP requests.
 * Per the MCP Streamable HTTP transport spec, a stateless server with no session
 * state assumes `2025-03-26` when the header is omitted; because this endpoint
 * supports `2025-11-25` and `2025-06-18`, both omitted headers (assumed
 * `2025-03-26`) and other unsupported values are rejected with HTTP 400.
 */
export function validateMcpProtocolHeader(
  request: Request
): { ok: true; protocolVersion: string } | { ok: false; requested: string } {
  const rawHeader = request.headers.get('mcp-protocol-version')?.trim();
  const effectiveVersion =
    rawHeader || MCP_MISSING_HEADER_ASSUMED_PROTOCOL_VERSION;
  if (SUPPORTED_PROTOCOL_SET.has(effectiveVersion)) {
    return { ok: true, protocolVersion: effectiveVersion };
  }
  return { ok: false, requested: effectiveVersion };
}

export function buildMcpResponseHeaders(
  options: {
    allowedOrigin?: string | null;
    extra?: Record<string, string>;
    protocolVersion?: string;
  } = {}
): Record<string, string> {
  const protocolVersion =
    options.protocolVersion ?? PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION;
  return buildAgenticDiscoveryHeaders('/api/mcp', {
    ...(options.allowedOrigin
      ? {
          'Access-Control-Allow-Origin': options.allowedOrigin,
          'Access-Control-Allow-Methods': MCP_ALLOWED_METHODS,
          'Access-Control-Allow-Headers': MCP_ALLOWED_HEADERS,
          'Access-Control-Expose-Headers': MCP_EXPOSED_HEADERS,
        }
      : {}),
    Vary: 'Origin, Accept',
    'MCP-Protocol-Version': protocolVersion,
    ...options.extra,
  });
}

export function mcpJsonRpcResult(
  id: PublicMcpJsonRpcId,
  result: Record<string, unknown>,
  headers: Record<string, string>
): NextResponse {
  return NextResponse.json(
    { jsonrpc: '2.0', id, result },
    { status: 200, headers }
  );
}

export function mcpJsonRpcError(
  id: PublicMcpJsonRpcId | null,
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

export type PublicMcpAccessResult =
  | {
      ok: true;
      baseUrl: string;
      baseHeaders: Record<string, string>;
      allowedOrigin: string | null;
      merchant: CachedMerchant;
      hostname: string;
    }
  | { ok: false; response: NextResponse };

export async function resolvePublicMcpAccess(
  request: Request
): Promise<PublicMcpAccessResult> {
  const baseUrl = buildRequestBaseUrl(request);
  const originCheck = validateMcpOrigin(request, baseUrl);
  if (!originCheck.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Forbidden: untrusted Origin header' },
        { status: 403, headers: buildMcpResponseHeaders() }
      ),
    };
  }

  const baseHeaders = buildMcpResponseHeaders({
    allowedOrigin: originCheck.allowedOrigin,
  });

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
    return { ok: false, response: blocked };
  }

  if (!resolved.isStorefrontHost || !resolved.merchant) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'MCP endpoint is only available on published storefront hosts',
        },
        {
          status: 404,
          headers: buildMcpResponseHeaders({
            allowedOrigin: originCheck.allowedOrigin,
            extra: { 'X-Robots-Tag': 'noindex, noarchive' },
          }),
        }
      ),
    };
  }

  return {
    ok: true,
    baseUrl,
    baseHeaders,
    allowedOrigin: originCheck.allowedOrigin,
    merchant: resolved.merchant,
    hostname: resolved.hostname,
  };
}
