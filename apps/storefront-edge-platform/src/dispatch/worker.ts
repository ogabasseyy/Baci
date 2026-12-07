import {
  applyGovernedWorkerResponseHeaders,
  buildEdgeStorefrontCsp,
} from './csp-policy';
import {
  governedBadGatewayResponse,
  isBodylessMethod,
  MAX_DISPATCH_BODY_BYTES,
  proxyPlatformOriginRequest,
} from './origin-proxy';
import { verifyProductionEdgeServingState } from './publication-gate';
import {
  maybeServeEarlySwTombstone,
  readBoundedRequestBody,
  serveR2StaticAsset,
  terminalResponse,
} from './r2-static-assets';
import {
  extractOriginForwardedCredentials,
  shouldOverrideUserWorkerToOrigin,
} from './request-overrides';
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

    let serving: Awaited<ReturnType<typeof verifyProductionEdgeServingState>>;
    try {
      serving = await verifyProductionEdgeServingState({
        supabaseUrl: env.SUPABASE_URL,
        supabaseAnonKey: env.SUPABASE_ANON_KEY,
        tenant,
        lookup: hostParsed,
        signal: request.signal,
        ctx,
      });
    } catch {
      return terminalResponse(502, isPreview);
    }
    if (serving.state === 'unpublished')
      return terminalResponse(404, isPreview);
    if (serving.state === 'unavailable')
      return terminalResponse(502, isPreview);

    const cspHeader = buildEdgeStorefrontCsp({
      merchantSlug: tenant.merchantSlug,
      mode: tenant.mode,
      platformRootDomain: env.BACI_PLATFORM_ROOT_DOMAIN,
      isolatedStoreDomain: env.BACI_ISOLATED_STORE_DOMAIN,
      requestOrigin: url.origin,
      cspAllowlist: tenant.cspAllowlist,
      frameAncestorOrigins: tenant.frameAncestorOrigins,
    });

    const decision = classifyDispatchWaterfall({
      method: request.method,
      pathname: url.pathname,
      hostKind: hostParsed.hostKind,
      claimedRoutes: tenant.claimedRoutes,
      searchParams: url.searchParams,
      hasNextActionHeader: request.headers.has('next-action'),
    });

    const normPath =
      !url.pathname || url.pathname === '/'
        ? '/'
        : url.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
    const pathSegments = normPath === '/' ? [] : normPath.slice(1).split('/');
    const forwardedCredentials =
      !isPreview && (request.method === 'GET' || request.method === 'HEAD')
        ? extractOriginForwardedCredentials(request.headers)
        : null;
    const overrideToOrigin =
      forwardedCredentials !== null &&
      shouldOverrideUserWorkerToOrigin({
        method: request.method,
        normPath,
        segments: pathSegments,
        headers: request.headers,
        isPreview,
        credentials: forwardedCredentials,
      });

    if (serving.state === 'disabled') {
      if (hostParsed.hostKind === 'custom-domain') {
        if (decision.action === 'redirect-platform') {
          return new Response(null, {
            status: 307,
            headers: {
              location: `https://${tenant.merchantSlug}.${env.BACI_PLATFORM_ROOT_DOMAIN}${decision.targetPath}${url.search}`,
              'cache-control': 'private, no-store',
              'content-security-policy':
                "default-src 'none'; frame-ancestors 'none'",
              'x-content-type-options': 'nosniff',
            },
          });
        }
        if (decision.action === 'terminal' && decision.status === 405) {
          return terminalResponse(405, false, decision.allow);
        }
        return proxyPlatformOriginRequest(
          request,
          url,
          tenant,
          env,
          cspHeader,
          false,
          forwardedCredentials
        );
      }
      const fallbackHost =
        serving.activeCustomDomain ??
        `${tenant.merchantSlug}.${env.BACI_PLATFORM_ROOT_DOMAIN}`;
      return new Response(null, {
        status: 307,
        headers: {
          location: `https://${fallbackHost}${url.pathname}${url.search}`,
          'cache-control': 'private, no-store',
          'content-security-policy':
            "default-src 'none'; frame-ancestors 'none'",
          'x-content-type-options': 'nosniff',
        },
      });
    }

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
      if (
        tenant.edgeSwitchedAtMs !== null &&
        nowMs >= tenant.edgeSwitchedAtMs &&
        nowMs < tenant.edgeSwitchedAtMs + SEVEN_DAYS_MS
      ) {
        headers.set('clear-site-data', '"cache", "executionContexts"');
      }
      return new Response(null, { status: 307, headers });
    }

    if (
      decision.action === 'proxy-origin' ||
      (overrideToOrigin && decision.action === 'user-worker')
    ) {
      return proxyPlatformOriginRequest(
        request,
        url,
        tenant,
        env,
        cspHeader,
        isPreview,
        forwardedCredentials
      );
    }

    if (decision.action === 'terminal') {
      return terminalResponse(decision.status, isPreview, decision.allow);
    }

    const workerBody = isBodylessMethod(request.method)
      ? ({ ok: true, bytes: null } as const)
      : await readBoundedRequestBody(request, MAX_DISPATCH_BODY_BYTES);
    if (!workerBody.ok) {
      return terminalResponse(413, isPreview);
    }
    const cleanHeaders = new Headers(request.headers);
    cleanHeaders.delete('cookie');
    cleanHeaders.delete('authorization');
    cleanHeaders.delete('x-baci-edge-proxy');
    cleanHeaders.delete('x-baci-edge-proxy-token');
    cleanHeaders.delete('x-baci-edge-visitor-ip');
    const workerReq = new Request(url.toString(), {
      method: request.method,
      headers: cleanHeaders,
      body: workerBody.bytes ? workerBody.bytes.slice().buffer : null,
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
