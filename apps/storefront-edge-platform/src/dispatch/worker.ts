import {
  applyGovernedWorkerResponseHeaders,
  buildEdgeStorefrontCsp,
} from './csp-policy';
import { classifyDispatchWaterfall } from './route-waterfall';
import {
  parseIncomingStorefrontHost,
  type TenantEdgeDescriptor,
  validateTenantEdgeDescriptor,
} from './tenant-routing';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const ASSET_KEY_PATTERN =
  /^(?:([a-f0-9]{64})\/)?([a-z0-9][a-z0-9._/-]{0,120})$/i;

const SW_TOMBSTONE_JS = [
  "self.addEventListener('install', () => self.skipWaiting());",
  "self.addEventListener('activate', (event) => {",
  '  event.waitUntil(',
  '    self.registration.unregister()',
  "      .then(() => self.clients.matchAll({ type: 'window' }))",
  '      .then((clients) => { for (const c of clients) c.navigate(c.url); })',
  '  );',
  '});',
].join('\n');

export interface DispatchExtendedEnv extends Env {
  TENANT_MANIFEST_JSON?: string;
}

async function resolveTenantDescriptor(
  env: DispatchExtendedEnv,
  lookup:
    | { hostKind: 'isolated'; slug: string }
    | { hostKind: 'preview'; slug: string; previewBuildPrefix: string | null }
    | { hostKind: 'custom-domain'; hostname: string }
): Promise<TenantEdgeDescriptor | null> {
  if (env.TENANT_MANIFEST_JSON) {
    try {
      const parsed = JSON.parse(env.TENANT_MANIFEST_JSON) as Record<
        string,
        unknown
      >;
      const key =
        lookup.hostKind === 'custom-domain' ? lookup.hostname : lookup.slug;
      const entry = validateTenantEdgeDescriptor(parsed[key] ?? parsed.default);
      if (entry) return entry;
    } catch {
      return null;
    }
  }

  const r2Key =
    lookup.hostKind === 'custom-domain'
      ? `routing/domains/${lookup.hostname}.json`
      : lookup.hostKind === 'preview' && lookup.previewBuildPrefix
        ? `routing/previews/${lookup.slug}/${lookup.previewBuildPrefix}.json`
        : lookup.hostKind === 'preview'
          ? `routing/previews/${lookup.slug}/latest.json`
          : `routing/slugs/${lookup.slug}.json`;
  const obj = await env.RELEASE_ASSETS.get(r2Key);
  if (!obj) return null;
  if (obj.size > 65_536) return null;
  try {
    const json = await obj.json();
    return validateTenantEdgeDescriptor(json);
  } catch {
    return null;
  }
}

function terminalResponse(
  status: 404 | 405,
  isPreview: boolean,
  allow?: string
): Response {
  const headers = new Headers({
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  if (allow) headers.set('allow', allow);
  if (isPreview) headers.set('x-robots-tag', 'noindex, nofollow');
  return new Response(status === 405 ? 'Method Not Allowed' : 'Not Found', {
    status,
    headers,
  });
}

async function serveR2StaticAsset(
  env: DispatchExtendedEnv,
  tenant: TenantEdgeDescriptor,
  assetSubpath: string,
  method: string,
  isPreview: boolean
): Promise<Response> {
  if (assetSubpath.includes('..') || assetSubpath.startsWith('/')) {
    return terminalResponse(404, isPreview);
  }
  const match = ASSET_KEY_PATTERN.exec(assetSubpath);
  if (!match) return terminalResponse(404, isPreview);
  const hasExplicitDigest = match[1] !== undefined;
  const digest = (match[1] ?? tenant.buildDigest).toLowerCase();
  if (digest !== tenant.buildDigest) {
    return terminalResponse(404, isPreview);
  }
  const cacheControl = isPreview
    ? 'private, no-store'
    : hasExplicitDigest
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=0, must-revalidate';
  const relPath = match[2] ?? '';
  const r2Key = `releases/${tenant.merchantId}/${digest}/assets/${relPath}`;
  if (method === 'HEAD') {
    const head = await env.RELEASE_ASSETS.head(r2Key);
    if (!head) return terminalResponse(404, isPreview);
    const headers = new Headers({
      'cache-control': cacheControl,
      'x-content-type-options': 'nosniff',
      'content-length': String(head.size),
    });
    if (head.httpMetadata?.contentType) {
      headers.set('content-type', head.httpMetadata.contentType);
    }
    if (isPreview) headers.set('x-robots-tag', 'noindex, nofollow');
    return new Response(null, { status: 200, headers });
  }
  const obj = await env.RELEASE_ASSETS.get(r2Key);
  if (!obj) return terminalResponse(404, isPreview);
  const headers = new Headers({
    'cache-control': cacheControl,
    'x-content-type-options': 'nosniff',
  });
  if (obj.httpMetadata?.contentType) {
    headers.set('content-type', obj.httpMetadata.contentType);
  }
  if (isPreview) headers.set('x-robots-tag', 'noindex, nofollow');
  return new Response(obj.body, { status: 200, headers });
}

export default {
  async fetch(
    request: Request,
    env: DispatchExtendedEnv,
    _ctx: ExecutionContext
  ): Promise<Response> {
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
            'x-content-type-options': 'nosniff',
          },
        }
      );
    }

    if (decision.action === 'r2-asset') {
      return serveR2StaticAsset(
        env,
        tenant,
        decision.assetSubpath,
        request.method.toUpperCase(),
        isPreview
      );
    }

    if (decision.action === 'redirect-platform') {
      const dest = `https://${tenant.merchantSlug}.${env.BACI_PLATFORM_ROOT_DOMAIN}${decision.targetPath}${url.search}`;
      const headers = new Headers({
        location: dest,
        'cache-control': 'private, no-store',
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

    if (decision.action === 'proxy-origin') {
      const targetUrl = new URL(url.pathname + url.search, env.BACI_ORIGIN_URL);
      const fwdHeaders = new Headers(request.headers);
      if (hostParsed.hostKind === 'isolated') {
        fwdHeaders.delete('cookie');
      }
      fwdHeaders.set('x-forwarded-host', url.hostname);
      fwdHeaders.set('x-merchant-slug', tenant.merchantSlug);
      return fetch(
        new Request(targetUrl.toString(), {
          method: request.method,
          headers: fwdHeaders,
          body:
            request.method === 'GET' || request.method === 'HEAD'
              ? null
              : request.body,
          redirect: 'manual',
        })
      );
    }

    if (decision.action === 'terminal') {
      return terminalResponse(decision.status, isPreview, decision.allow);
    }

    // Row 8 (or claimed Row 3/5/7): Invoke Merchant User Worker with outbound tenant binding
    const cleanHeaders = new Headers(request.headers);
    cleanHeaders.delete('cookie');
    cleanHeaders.delete('authorization');
    const workerReq = new Request(url.toString(), {
      method: request.method,
      headers: cleanHeaders,
    });

    const cspHeader = buildEdgeStorefrontCsp({
      merchantSlug: tenant.merchantSlug,
      platformRootDomain: env.BACI_PLATFORM_ROOT_DOMAIN,
      isolatedStoreDomain: env.BACI_ISOLATED_STORE_DOMAIN,
      requestOrigin: url.origin,
      cspAllowlist: tenant.cspAllowlist,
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
      return applyGovernedWorkerResponseHeaders(
        new Response('Bad Gateway', {
          status: 502,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        }),
        { cspHeader, isPreview }
      );
    }
  },
} satisfies ExportedHandler<DispatchExtendedEnv>;
