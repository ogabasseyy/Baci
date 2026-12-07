import {
  applyGovernedOriginResponseHeaders,
  applyGovernedWorkerResponseHeaders,
  buildEdgeStorefrontCsp,
} from './csp-policy';
import { verifyProductionEdgeServingState } from './publication-gate';
import {
  maybeServeEarlySwTombstone,
  readBoundedRequestBody,
  serveR2StaticAsset,
  terminalResponse,
} from './r2-static-assets';
import { classifyDispatchWaterfall } from './route-waterfall';
import {
  parseIncomingStorefrontHost,
  resolveTenantDescriptor,
  type TenantEdgeDescriptor,
} from './tenant-routing';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface DispatchExtendedEnv extends Env {
  TENANT_MANIFEST_JSON?: string;
  EDGE_PROXY_SHARED_SECRET?: string;
  SUPABASE_ANON_KEY?: string;
}

function governedBadGatewayResponse(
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

export default {
  async fetch(
    request: Request,
    env: DispatchExtendedEnv,
    ctx: ExecutionContext
  ): Promise<Response> {
    if (
      !env.BACI_ORIGIN_URL ||
      !env.BACI_PLATFORM_ROOT_DOMAIN ||
      !env.BACI_ISOLATED_STORE_DOMAIN ||
      !env.BACI_PREVIEW_DOMAIN
    ) {
      return terminalResponse(500, false);
    }
    const url = new URL(request.url);
    const hostParsed = parseIncomingStorefrontHost(url.host, {
      isolatedStoreDomain: env.BACI_ISOLATED_STORE_DOMAIN,
      previewDomain: env.BACI_PREVIEW_DOMAIN,
    });
    if (!hostParsed) return terminalResponse(404, false);
    const isPreview = hostParsed.hostKind === 'preview';
    // Serve Service Worker tombstones ahead of descriptor/publication checks so disabled/unpublished
    // hosts still unregister stale SWs instead of failing SW script update redirects.
    const earlyTombstone = maybeServeEarlySwTombstone(
      url.pathname,
      request.method,
      isPreview
    );
    if (earlyTombstone) return earlyTombstone;

    let tenant: TenantEdgeDescriptor | null;
    try {
      tenant = await resolveTenantDescriptor(env, hostParsed);
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'r2_descriptor_read_failed',
          hostname: url.hostname,
          error: err instanceof Error ? err.message : 'unknown_error',
        })
      );
      return terminalResponse(502, isPreview);
    }
    if (!tenant) return terminalResponse(404, isPreview);

    const servingState = await verifyProductionEdgeServingState({
      supabaseUrl: env.SUPABASE_URL,
      supabaseAnonKey: env.SUPABASE_ANON_KEY,
      hasInlineManifest: Boolean(env.TENANT_MANIFEST_JSON),
      tenant,
      lookup: hostParsed,
      signal: request.signal,
      ctx,
    });
    if (servingState === 'unpublished') {
      return terminalResponse(404, false);
    }
    if (servingState === 'unavailable') {
      return terminalResponse(502, false);
    }
    if (servingState === 'disabled') {
      return new Response(null, {
        status: 307,
        headers: {
          location: `https://${tenant.merchantSlug}.${env.BACI_PLATFORM_ROOT_DOMAIN}${url.pathname}${url.search}`,
          'cache-control': 'private, no-store',
          'content-security-policy':
            "default-src 'none'; frame-ancestors 'none'",
          'x-content-type-options': 'nosniff',
        },
      });
    }

    const decision = classifyDispatchWaterfall({
      method: request.method,
      pathname: url.pathname,
      hostKind: hostParsed.hostKind,
      claimedRoutes: tenant.claimedRoutes,
    });

    if (decision.action === 'sw-tombstone') {
      return terminalResponse(404, isPreview);
    }

    if (decision.action === 'r2-asset') {
      try {
        return await serveR2StaticAsset(
          env.RELEASE_ASSETS,
          tenant,
          decision.assetSubpath,
          decision.expectedSlug,
          request.method.toUpperCase(),
          isPreview
        );
      } catch (err) {
        console.error(
          JSON.stringify({
            event: 'r2_asset_read_failed',
            merchantId: tenant.merchantId,
            error: err instanceof Error ? err.message : 'unknown_error',
          })
        );
        return terminalResponse(502, isPreview);
      }
    }

    if (decision.action === 'redirect-platform') {
      const dest = `https://${tenant.merchantSlug}.${env.BACI_PLATFORM_ROOT_DOMAIN}${decision.targetPath}${url.search}`;
      const headers = new Headers({
        location: dest,
        'cache-control': 'private, no-store',
        'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
        'x-content-type-options': 'nosniff',
      });
      const nowMs = Date.now();
      // Omit "storage" on active edge origins because full-code storefronts persist
      // their bearer cart session in localStorage (packages/experience-sdk/src/edge-cart-storage.ts).
      if (
        tenant.edgeSwitchedAtMs !== null &&
        nowMs >= tenant.edgeSwitchedAtMs &&
        nowMs < tenant.edgeSwitchedAtMs + SEVEN_DAYS_MS
      ) {
        headers.set('clear-site-data', '"cache", "executionContexts"');
      }
      return new Response(null, { status: 307, headers });
    }

    const cspHeader = buildEdgeStorefrontCsp({
      merchantSlug: tenant.merchantSlug,
      mode: tenant.mode,
      platformRootDomain: env.BACI_PLATFORM_ROOT_DOMAIN,
      isolatedStoreDomain: env.BACI_ISOLATED_STORE_DOMAIN,
      requestOrigin: url.origin,
      cspAllowlist: tenant.cspAllowlist,
      frameAncestorOrigins: tenant.frameAncestorOrigins,
    });

    if (decision.action === 'proxy-origin') {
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
      fwdHeaders.delete('x-baci-edge-proxy');
      fwdHeaders.delete('x-baci-edge-proxy-token');
      fwdHeaders.delete('x-baci-edge-visitor-ip');
      fwdHeaders.set('x-baci-edge-proxy-token', proxySecret);
      if (ingressVisitorIp) {
        fwdHeaders.set('x-baci-edge-visitor-ip', ingressVisitorIp);
      }
      fwdHeaders.set('x-forwarded-host', url.hostname);
      const isBodyless =
        request.method === 'GET' ||
        request.method === 'HEAD' ||
        request.method === 'OPTIONS';
      const bodyResult = isBodyless
        ? ({ ok: true, bytes: null } as const)
        : await readBoundedRequestBody(request, 262_144);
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
        return applyGovernedOriginResponseHeaders(originRes, {
          cspHeader,
          merchantSlug: tenant.merchantSlug,
          platformRootDomain: env.BACI_PLATFORM_ROOT_DOMAIN,
          isolatedStoreDomain: env.BACI_ISOLATED_STORE_DOMAIN,
          previewDomain: env.BACI_PREVIEW_DOMAIN,
          isPreview,
        });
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

    if (decision.action === 'terminal') {
      return terminalResponse(decision.status, isPreview, decision.allow);
    }

    // Row 8 (or claimed Row 3/5/7): Invoke Merchant User Worker with outbound tenant binding
    const cleanHeaders = new Headers(request.headers);
    cleanHeaders.delete('cookie');
    cleanHeaders.delete('authorization');
    cleanHeaders.delete('x-baci-edge-proxy');
    cleanHeaders.delete('x-baci-edge-proxy-token');
    cleanHeaders.delete('x-baci-edge-visitor-ip');
    const workerReq = new Request(url.toString(), {
      method: request.method,
      headers: cleanHeaders,
    });

    try {
      const namespace = isPreview
        ? env.STOREFRONT_PREVIEW
        : env.STOREFRONT_PROD;
      const userWorker = namespace.get(
        tenant.scriptName,
        {},
        {
          outbound: {
            merchantId: tenant.merchantId,
            merchantSlug: tenant.merchantSlug,
          },
        }
      );
      const upstreamRes = await userWorker.fetch(workerReq);
      return applyGovernedWorkerResponseHeaders(upstreamRes, {
        cspHeader,
        isPreview,
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'user_worker_invocation_failed',
          merchantId: tenant.merchantId,
          scriptName: tenant.scriptName,
          error: err instanceof Error ? err.message : 'unknown_error',
        })
      );
      return governedBadGatewayResponse(cspHeader, isPreview);
    }
  },
} satisfies ExportedHandler<DispatchExtendedEnv>;
