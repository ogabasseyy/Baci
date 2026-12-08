import { buildEdgeStorefrontCsp } from './csp-policy';
import {
  buildPlatformRedirectResponse,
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
  shouldOverrideUserWorkerToOrigin,
  verifyOriginForwardedCredentials,
} from './request-overrides';
import {
  classifyDispatchWaterfall,
  decodeAndNormalizeWaterfallPathname,
} from './route-waterfall';
import {
  parseIncomingStorefrontHost,
  resolveTenantDescriptor,
  type TenantEdgeDescriptor,
} from './tenant-routing';
import { governUserWorkerExecutionResponse } from './worker-response-governance';

export interface DispatchExtendedEnv extends Env {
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
    const checkSw = () =>
      maybeServeEarlySwTombstone(url.pathname, request.method, isPreview);
    // First-party Baci zones serve SW tombstones ahead of descriptor/publication checks; SaaS custom domains require a known descriptor first.
    if (
      hostParsed.hostKind === 'isolated' ||
      (isPreview && hostParsed.previewBuildPrefix !== null)
    ) {
      const sw = checkSw();
      if (sw) return sw;
    }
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
    const customDomainSw = checkSw();
    if (customDomainSw) return customDomainSw;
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

    const effectiveTenant =
      serving.state === 'disabled' &&
      serving.resolvedMerchantSlug &&
      serving.resolvedMerchantSlug !== tenant.merchantSlug
        ? { ...tenant, merchantSlug: serving.resolvedMerchantSlug }
        : tenant;

    const cspHeader = buildEdgeStorefrontCsp({
      merchantSlug: effectiveTenant.merchantSlug,
      mode: effectiveTenant.mode,
      platformRootDomain: env.BACI_PLATFORM_ROOT_DOMAIN,
      isolatedStoreDomain: env.BACI_ISOLATED_STORE_DOMAIN,
      requestOrigin: url.origin,
      cspAllowlist: effectiveTenant.cspAllowlist,
      frameAncestorOrigins: effectiveTenant.frameAncestorOrigins,
    });

    const decision = classifyDispatchWaterfall({
      method: request.method,
      pathname: url.pathname,
      hostKind: hostParsed.hostKind,
      claimedRoutes: tenant.claimedRoutes,
      searchParams: url.searchParams,
      hasNextActionHeader: request.headers.has('next-action'),
    });

    const decodedPath = decodeAndNormalizeWaterfallPathname(url.pathname);
    if (!decodedPath.ok) {
      return terminalResponse(404, isPreview);
    }
    const { normPath, encodedPath, segments: pathSegments } = decodedPath;
    const canonicalUrl = new URL(url.toString());
    canonicalUrl.pathname = encodedPath;
    const forwardedCredentials = !isPreview
      ? await verifyOriginForwardedCredentials(
          request.headers,
          tenant.merchantId,
          env.EDGE_PROXY_SHARED_SECRET
        )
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

    if (decision.action === 'sw-tombstone')
      return terminalResponse(404, isPreview);

    if (serving.state === 'disabled') {
      if (decision.action === 'r2-asset') {
        return terminalResponse(404, isPreview);
      }
      if (decision.action === 'redirect-platform') {
        return buildPlatformRedirectResponse(
          `https://${effectiveTenant.merchantSlug}.${env.BACI_PLATFORM_ROOT_DOMAIN}${decision.targetPath}${url.search}`,
          effectiveTenant.edgeSwitchedAtMs
        );
      }
      if (
        decision.action === 'terminal' &&
        (decision.status === 405 || pathSegments[0]?.toLowerCase() === 'api')
      ) {
        return terminalResponse(decision.status, isPreview, decision.allow);
      }
      if (
        hostParsed.hostKind === 'custom-domain' ||
        decision.action === 'proxy-origin' ||
        decision.row === 3
      ) {
        return proxyPlatformOriginRequest(
          request,
          canonicalUrl,
          effectiveTenant,
          env,
          cspHeader,
          isPreview,
          forwardedCredentials
        );
      }
      const fallbackHost =
        serving.activeCustomDomain ??
        `${effectiveTenant.merchantSlug}.${env.BACI_PLATFORM_ROOT_DOMAIN}`;
      return buildPlatformRedirectResponse(
        `https://${fallbackHost}${encodedPath}${url.search}`,
        null
      );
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
      return buildPlatformRedirectResponse(
        `https://${tenant.merchantSlug}.${env.BACI_PLATFORM_ROOT_DOMAIN}${decision.targetPath}${url.search}`,
        tenant.edgeSwitchedAtMs
      );
    }
    if (
      decision.action === 'proxy-origin' ||
      (overrideToOrigin && decision.action === 'user-worker')
    ) {
      return proxyPlatformOriginRequest(
        request,
        canonicalUrl,
        tenant,
        env,
        cspHeader,
        isPreview,
        forwardedCredentials
      );
    }

    if (decision.action === 'terminal')
      return terminalResponse(decision.status, isPreview, decision.allow);
    const workerBody = isBodylessMethod(request.method)
      ? ({ ok: true, bytes: null } as const)
      : await readBoundedRequestBody(request, MAX_DISPATCH_BODY_BYTES);
    if (!workerBody.ok) return terminalResponse(413, isPreview);
    const cleanHeaders = new Headers(request.headers);
    cleanHeaders.delete('cookie');
    cleanHeaders.delete('authorization');
    cleanHeaders.delete('proxy-authorization');
    cleanHeaders.delete('x-supabase-auth-token');
    cleanHeaders.delete('x-baci-edge-proxy');
    cleanHeaders.delete('x-baci-edge-proxy-token');
    cleanHeaders.delete('x-baci-edge-visitor-ip');
    const workerReq = new Request(canonicalUrl.toString(), {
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
          limits: { cpuMs: 50, subRequests: 8 },
          outbound: {
            merchantId: tenant.merchantId,
            merchantSlug: tenant.merchantSlug,
            isPreview,
            buildDigest: tenant.buildDigest,
          },
        }
      );
      const upstreamRes = await userWorker.fetch(workerReq);
      return await governUserWorkerExecutionResponse({
        upstreamRes,
        requestMethod: request.method,
        isPreview,
        forwardedCredentials,
        effectiveTenant,
        platformRootDomain: env.BACI_PLATFORM_ROOT_DOMAIN,
        isolatedStoreDomain: env.BACI_ISOLATED_STORE_DOMAIN,
        requestOrigin: url.origin,
        baseCspHeader: cspHeader,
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
