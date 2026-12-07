import {
  applyGovernedOriginResponseHeaders,
  applyGovernedWorkerResponseHeaders,
} from './csp-policy';
import { readBoundedRequestBody, terminalResponse } from './r2-static-assets';
import type { TenantEdgeDescriptor } from './tenant-routing';

export const MAX_DISPATCH_BODY_BYTES = 262_144;

export interface OriginProxyEnv {
  BACI_ORIGIN_URL: string;
  BACI_PLATFORM_ROOT_DOMAIN: string;
  BACI_ISOLATED_STORE_DOMAIN: string;
  BACI_PREVIEW_DOMAIN: string;
  EDGE_PROXY_SHARED_SECRET?: string;
}

export function isBodylessMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS';
}

const DRAFT_COOKIE_NAMES = new Set([
  '__prerender_bypass',
  '__next_preview_data',
]);

export function extractNextDraftModeCookieHeader(
  rawCookie: string | null
): string | null {
  if (!rawCookie || rawCookie.length > 8_192) return null;
  const pairs: string[] = [];
  for (const part of rawCookie.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (
      DRAFT_COOKIE_NAMES.has(name) &&
      val.length > 0 &&
      !/[\r\n\0]/.test(val)
    ) {
      pairs.push(`${name}=${val}`);
    }
  }
  return pairs.length > 0 ? pairs.join('; ') : null;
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
  draftCookieHeader?: string | null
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
  const fwdHeaders = new Headers(request.headers);
  fwdHeaders.delete('host');
  fwdHeaders.delete('cookie');
  fwdHeaders.delete('authorization');
  if (draftCookieHeader) {
    fwdHeaders.set('cookie', draftCookieHeader);
  }
  fwdHeaders.delete('x-baci-edge-proxy');
  fwdHeaders.delete('x-baci-edge-proxy-token');
  fwdHeaders.delete('x-baci-edge-visitor-ip');
  fwdHeaders.set('x-baci-edge-proxy-token', proxySecret);
  if (ingressVisitorIp) {
    fwdHeaders.set('x-baci-edge-visitor-ip', ingressVisitorIp);
  }
  fwdHeaders.set('x-forwarded-host', url.hostname);
  const bodyResult = isBodylessMethod(request.method)
    ? ({ ok: true, bytes: null } as const)
    : await readBoundedRequestBody(request, MAX_DISPATCH_BODY_BYTES);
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
    const governed = applyGovernedOriginResponseHeaders(originRes, {
      cspHeader,
      merchantSlug: tenant.merchantSlug,
      platformRootDomain: env.BACI_PLATFORM_ROOT_DOMAIN,
      isolatedStoreDomain: env.BACI_ISOLATED_STORE_DOMAIN,
      previewDomain: env.BACI_PREVIEW_DOMAIN,
      cspAllowlist: tenant.cspAllowlist,
      isPreview,
    });
    if (draftCookieHeader) {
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
