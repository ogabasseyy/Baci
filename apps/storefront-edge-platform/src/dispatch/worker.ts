import {
  applyGovernedOriginResponseHeaders,
  applyGovernedWorkerResponseHeaders,
  buildEdgeStorefrontCsp,
} from './csp-policy';
import {
  readBoundedRequestBody,
  serveR2StaticAsset,
  terminalResponse,
} from './r2-static-assets';
import { classifyDispatchWaterfall } from './route-waterfall';
import {
  parseIncomingStorefrontHost,
  type StorefrontHostLookup,
  type TenantEdgeDescriptor,
  validateTenantEdgeDescriptor,
  verifyDescriptorMatchesHost,
} from './tenant-routing';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const SW_TOMBSTONE_JS =
  "self.addEventListener('install',()=>self.skipWaiting());\n" +
  "self.addEventListener('activate',(e)=>e.waitUntil(self.registration.unregister()" +
  ".then(()=>self.clients.matchAll({type:'window'})).then((cs)=>{for(const c of cs)c.navigate(c.url);})));";

export interface DispatchExtendedEnv extends Env {
  TENANT_MANIFEST_JSON?: string;
  EDGE_PROXY_SHARED_SECRET?: string;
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

async function readDescriptorKey(
  bucket: R2Bucket,
  key: string
): Promise<TenantEdgeDescriptor | null> {
  const obj = await bucket.get(key);
  if (!obj || obj.size > 65_536) return null;
  try {
    return validateTenantEdgeDescriptor(await obj.json());
  } catch {
    return null;
  }
}

async function resolveTenantDescriptor(
  env: DispatchExtendedEnv,
  lookup: StorefrontHostLookup
): Promise<TenantEdgeDescriptor | null> {
  if (env.TENANT_MANIFEST_JSON) {
    try {
      const parsed = JSON.parse(env.TENANT_MANIFEST_JSON) as Record<
        string,
        unknown
      >;
      const key =
        lookup.hostKind === 'custom-domain' ? lookup.hostname : lookup.slug;
      return verifyDescriptorMatchesHost(
        validateTenantEdgeDescriptor(parsed[key]),
        lookup
      );
    } catch {
      return null;
    }
  }

  if (lookup.hostKind === 'preview' && lookup.previewBuildPrefix) {
    const byHost = await readDescriptorKey(
      env.RELEASE_ASSETS,
      `routing/previews/hosts/${lookup.previewHostLabel}.json`
    );
    if (byHost) return verifyDescriptorMatchesHost(byHost, lookup);
    return verifyDescriptorMatchesHost(
      await readDescriptorKey(
        env.RELEASE_ASSETS,
        `routing/previews/${lookup.slug}/${lookup.previewBuildPrefix}.json`
      ),
      lookup
    );
  }
  const r2Key =
    lookup.hostKind === 'custom-domain'
      ? `routing/domains/${lookup.hostname}.json`
      : lookup.hostKind === 'preview'
        ? `routing/previews/${lookup.slug}/latest.json`
        : `routing/slugs/${lookup.slug}.json`;
  return verifyDescriptorMatchesHost(
    await readDescriptorKey(env.RELEASE_ASSETS, r2Key),
    lookup
  );
}

export default {
  async fetch(
    request: Request,
    env: DispatchExtendedEnv,
    _ctx: ExecutionContext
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

    const tenant = await resolveTenantDescriptor(env, hostParsed);
    if (!tenant) return terminalResponse(404, isPreview);

    const decision = classifyDispatchWaterfall({
      method: request.method,
      pathname: url.pathname,
      hostKind: hostParsed.hostKind,
      claimedRoutes: tenant.claimedRoutes,
    });

    if (decision.action === 'sw-tombstone') {
      return new Response(
        request.method.toUpperCase() === 'HEAD' ? null : SW_TOMBSTONE_JS,
        {
          status: 200,
          headers: {
            'content-type': 'application/javascript; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy':
              "default-src 'none'; frame-ancestors 'none'",
            'x-content-type-options': 'nosniff',
          },
        }
      );
    }

    if (decision.action === 'r2-asset') {
      return serveR2StaticAsset(
        env.RELEASE_ASSETS,
        tenant,
        decision.assetSubpath,
        decision.expectedSlug,
        request.method.toUpperCase(),
        isPreview
      );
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
        headers.set('clear-site-data', '"storage", "executionContexts"');
      }
      return new Response(null, { status: 307, headers });
    }

    const cspHeader = buildEdgeStorefrontCsp({
      merchantSlug: tenant.merchantSlug,
      platformRootDomain: env.BACI_PLATFORM_ROOT_DOMAIN,
      isolatedStoreDomain: env.BACI_ISOLATED_STORE_DOMAIN,
      requestOrigin: url.origin,
      cspAllowlist: tenant.cspAllowlist,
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
