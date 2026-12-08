import {
  applyGovernedOriginResponseHeaders,
  applyGovernedWorkerResponseHeaders,
} from './csp-policy';
import { extractNextBootstrapInlineScriptHashes } from './html-script-nonce';
import { readBoundedRequestBody, terminalResponse } from './r2-static-assets';
import type { OriginForwardedCredentials } from './request-overrides';
import {
  expectedPreviewSlugPart,
  type TenantEdgeDescriptor,
} from './tenant-routing';
import { decodeAndNormalizeWaterfallPathname } from './waterfall-patterns';
import { hasAnyForwardedOriginCredential } from './worker-response-governance';

export const MAX_DISPATCH_BODY_BYTES = 262_144;
export const MAX_ORIGIN_PROXY_BODY_BYTES = 2 * 1024 * 1024;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function buildPlatformRedirectResponse(
  location: string,
  edgeSwitchedAtMs: number | null
): Response {
  const headers = new Headers({
    location,
    'cache-control': 'private, no-store',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
  });
  const nowMs = Date.now();
  if (
    edgeSwitchedAtMs !== null &&
    nowMs >= edgeSwitchedAtMs &&
    nowMs < edgeSwitchedAtMs + SEVEN_DAYS_MS
  ) {
    headers.set('clear-site-data', '"cache", "executionContexts"');
  }
  return new Response(null, { status: 307, headers });
}

export interface OriginProxyEnv {
  BACI_ORIGIN_URL: string;
  BACI_PLATFORM_ROOT_DOMAIN: string;
  BACI_ISOLATED_STORE_DOMAIN: string;
  BACI_PREVIEW_DOMAIN: string;
  SUPABASE_URL?: string;
  EDGE_PROXY_SHARED_SECRET?: string;
}

export function isBodylessMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS';
}

export function governedBadGatewayResponse(
  cspHeader: string,
  isPreview: boolean
): Response {
  return applyGovernedWorkerResponseHeaders(
    new Response('Bad Gateway', {
      status: 502,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    }),
    { cspHeader, isPreview }
  );
}

export async function proxyPlatformOriginRequest(
  request: Request,
  url: URL,
  tenant: TenantEdgeDescriptor,
  env: OriginProxyEnv,
  cspHeader: string,
  isPreview: boolean,
  forwardedCredentials?: OriginForwardedCredentials | null
): Promise<Response> {
  const proxySecret = env.EDGE_PROXY_SHARED_SECRET?.trim() ?? '';
  if (proxySecret.length < 32) {
    return terminalResponse(500, isPreview);
  }
  const ingressVisitorIp =
    request.headers.get('cf-connecting-ip')?.trim() ?? '';
  const originBase = new URL(env.BACI_ORIGIN_URL);
  const portPart = originBase.port ? `:${originBase.port}` : '';
  const targetUrl = new URL(
    `${originBase.protocol}//${tenant.merchantSlug}.${env.BACI_PLATFORM_ROOT_DOMAIN}${portPart}${url.pathname}${url.search}`
  );
  const decodedPath = decodeAndNormalizeWaterfallPathname(url.pathname);
  const normLower = decodedPath.ok ? decodedPath.normPath.toLowerCase() : '';
  if (normLower === '/api/storefront/products') {
    const requestedMerchant = targetUrl.searchParams.get('merchant_id')?.trim();
    if (
      requestedMerchant &&
      requestedMerchant.toLowerCase() !== tenant.merchantId.toLowerCase()
    ) {
      return terminalResponse(403, isPreview);
    }
    targetUrl.searchParams.set('merchant_id', tenant.merchantId);
  } else if (
    normLower === '/api/blog/preview' ||
    normLower === '/api/storefront/auth/session'
  ) {
    const requestedSlug = targetUrl.searchParams.get('merchantSlug')?.trim();
    if (
      requestedSlug &&
      requestedSlug.toLowerCase() !== tenant.merchantSlug.toLowerCase()
    ) {
      return terminalResponse(403, isPreview);
    }
    targetUrl.searchParams.set('merchantSlug', tenant.merchantSlug);
  }
  const fwdHeaders = new Headers(request.headers);
  for (const strippedHeader of [
    'host',
    'cookie',
    'authorization',
    'proxy-authorization',
    'x-supabase-auth-token',
    'cf-connecting-ip',
    'cf-connecting-ipv6',
    'cf-pseudo-ipv4',
    'true-client-ip',
    'x-client-ip',
    'x-real-ip',
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-proto',
    'x-forwarded-port',
    'forwarded',
    'x-vercel-forwarded-for',
    'x-vercel-proxied-for',
  ]) {
    fwdHeaders.delete(strippedHeader);
  }
  // Translate same-origin `Origin`/`Referer` headers to the upstream `<slug>.<platformRoot>`
  // origin so origin CSRF & cart same-origin guards (`resolveVerifiedCartCorsOrigin`) succeed
  // while leaving any cross-origin `Origin !== url.origin` untouched to fail closed (`403`).
  const rawOrigin = request.headers.get('origin');
  if (rawOrigin) {
    try {
      const parsedOrigin = new URL(rawOrigin.trim());
      if (parsedOrigin.origin.toLowerCase() === url.origin.toLowerCase()) {
        fwdHeaders.set('origin', targetUrl.origin);
      }
    } catch {
      // Leave malformed Origin untouched so origin rejects it fail-closed.
    }
  }
  const rawReferer = request.headers.get('referer');
  if (rawReferer) {
    try {
      const parsedRef = new URL(rawReferer.trim());
      if (parsedRef.origin.toLowerCase() === url.origin.toLowerCase()) {
        fwdHeaders.set(
          'referer',
          `${targetUrl.origin}${parsedRef.pathname}${parsedRef.search}`
        );
      }
    } catch {
      // Leave malformed Referer untouched.
    }
  }
  if (forwardedCredentials?.cookieHeader) {
    fwdHeaders.set('cookie', forwardedCredentials.cookieHeader);
  }
  if (forwardedCredentials?.authorizationHeader) {
    fwdHeaders.set('authorization', forwardedCredentials.authorizationHeader);
  }
  if (forwardedCredentials?.supabaseAuthTokenHeader) {
    fwdHeaders.set(
      'x-supabase-auth-token',
      forwardedCredentials.supabaseAuthTokenHeader
    );
  }
  fwdHeaders.delete('x-baci-edge-proxy');
  fwdHeaders.delete('x-baci-edge-proxy-token');
  fwdHeaders.delete('x-baci-edge-visitor-ip');
  fwdHeaders.set('x-baci-edge-proxy-token', proxySecret);
  if (ingressVisitorIp) {
    fwdHeaders.set('x-baci-edge-visitor-ip', ingressVisitorIp);
  }
  fwdHeaders.set('x-forwarded-host', url.hostname);
  let bodyResult: { ok: true; bytes: Uint8Array | null } | { ok: false };
  try {
    bodyResult = isBodylessMethod(request.method)
      ? ({ ok: true, bytes: null } as const)
      : await readBoundedRequestBody(request, MAX_ORIGIN_PROXY_BODY_BYTES);
  } catch {
    return governedBadGatewayResponse(cspHeader, isPreview);
  }
  if (!bodyResult.ok) {
    return terminalResponse(413, isPreview);
  }
  try {
    const originRes = await fetch(
      new Request(targetUrl.toString(), {
        method: request.method,
        headers: fwdHeaders,
        body: bodyResult.bytes ? bodyResult.bytes.slice().buffer : null,
        redirect: 'manual',
      })
    );
    const { response: inspectedOriginRes, sha256Tokens } =
      await extractNextBootstrapInlineScriptHashes(originRes);
    const previewSlug = await expectedPreviewSlugPart(tenant.merchantSlug);
    const previewHostOrigin = `https://${previewSlug}--${tenant.buildDigest.slice(0, 12).toLowerCase()}.${env.BACI_PREVIEW_DOMAIN}`;
    const hasForwardedCreds =
      hasAnyForwardedOriginCredential(forwardedCredentials);
    const isRead =
      request.method.toUpperCase() === 'GET' ||
      request.method.toUpperCase() === 'HEAD';
    const isApiRoute =
      decodedPath.ok && (decodedPath.segments[0] ?? '').toLowerCase() === 'api';
    const governed = applyGovernedOriginResponseHeaders(inspectedOriginRes, {
      cspHeader,
      merchantId: tenant.merchantId,
      merchantSlug: tenant.merchantSlug,
      buildDigest: tenant.buildDigest,
      previewHostOrigin,
      platformRootDomain: env.BACI_PLATFORM_ROOT_DOMAIN,
      isolatedStoreDomain: env.BACI_ISOLATED_STORE_DOMAIN,
      previewDomain: env.BACI_PREVIEW_DOMAIN,
      supabaseUrl: env.SUPABASE_URL,
      cspAllowlist: tenant.cspAllowlist,
      verifiedInlineHashes: sha256Tokens,
      isPreview,
      preserveTrustedCacheControl:
        isRead && !isPreview && !hasForwardedCreds && !isApiRoute,
    });
    if (hasForwardedCreds) {
      governed.headers.set('cache-control', 'private, no-store');
    }
    return governed;
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'origin_proxy_fetch_failed',
        merchantId: tenant.merchantId,
        pathname: url.pathname,
        error: err instanceof Error ? err.message : 'unknown_error',
      })
    );
    return governedBadGatewayResponse(cspHeader, isPreview);
  }
}
