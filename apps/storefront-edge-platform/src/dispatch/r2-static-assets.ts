import type { TenantEdgeDescriptor } from './tenant-routing';

export interface AssetHttpMetadata {
  contentType?: string;
}

export interface AssetBucketLike {
  head(
    key: string
  ): Promise<{ size: number; httpMetadata?: AssetHttpMetadata } | null>;
  get(key: string): Promise<{
    body: ReadableStream | ArrayBuffer | string | null;
    httpMetadata?: AssetHttpMetadata;
  } | null>;
}

const ASSET_KEY_PATTERN =
  /^(?:([a-f0-9]{64})\/)?([a-z0-9][a-z0-9._/-]{0,120})$/i;

const SAFE_ASSET_CONTENT_TYPES = new Set([
  'application/javascript',
  'text/javascript',
  'text/css',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/svg+xml',
  'font/woff2',
  'font/woff',
]);

function sanitizeAssetContentType(raw?: string): string {
  const base = raw?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!SAFE_ASSET_CONTENT_TYPES.has(base)) return 'application/octet-stream';
  return base.startsWith('text/') || base === 'application/javascript'
    ? `${base}; charset=utf-8`
    : base;
}

export function terminalResponse(
  status: 403 | 404 | 405 | 413 | 500 | 502,
  isPreview: boolean,
  allow?: string
): Response {
  const headers = new Headers({
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
  });
  if (allow) headers.set('allow', allow);
  if (isPreview) headers.set('x-robots-tag', 'noindex, nofollow');
  const body =
    status === 403
      ? 'Forbidden'
      : status === 405
        ? 'Method Not Allowed'
        : status === 413
          ? 'Payload Too Large'
          : status === 500
            ? 'Internal Server Error'
            : status === 502
              ? 'Bad Gateway'
              : 'Not Found';
  return new Response(body, { status, headers });
}

const SW_TOMBSTONE_JS =
  "self.addEventListener('install',()=>self.skipWaiting());\n" +
  "self.addEventListener('activate',(e)=>e.waitUntil(self.registration.unregister()" +
  ".then(()=>self.clients.matchAll({type:'window'})).then((cs)=>{for(const c of cs)c.navigate(c.url);})));";

export function maybeServeEarlySwTombstone(
  pathname: string,
  method: string,
  isPreview: boolean
): Response | null {
  if (/%(?:2f|5c|00)/i.test(pathname)) return null;
  let decodedPath = pathname;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const norm =
    decodedPath.length > 1 && decodedPath.endsWith('/')
      ? decodedPath.replace(/\/{2,}/g, '/').slice(0, -1)
      : decodedPath.replace(/\/{2,}/g, '/') || '/';
  if (norm !== '/sw.js' && norm !== '/service-worker.js') return null;
  const upper = method.toUpperCase();
  if (upper !== 'GET' && upper !== 'HEAD') {
    return terminalResponse(405, isPreview, 'GET, HEAD');
  }
  const headers = new Headers({
    'content-type': 'application/javascript; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
  });
  if (isPreview) headers.set('x-robots-tag', 'noindex, nofollow');
  return new Response(upper === 'HEAD' ? null : SW_TOMBSTONE_JS, {
    status: 200,
    headers,
  });
}

export async function readBoundedRequestBody(
  request: Request,
  maxBytes = 262_144
): Promise<{ ok: true; bytes: Uint8Array | null } | { ok: false }> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false };
  }
  if (!request.body) return { ok: true, bytes: null };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

export async function serveR2StaticAsset(
  bucket: AssetBucketLike,
  tenant: TenantEdgeDescriptor,
  assetSubpath: string,
  expectedSlug: string | undefined,
  method: string,
  isPreview: boolean
): Promise<Response> {
  if (method !== 'GET' && method !== 'HEAD') {
    return terminalResponse(405, isPreview, 'GET, HEAD');
  }
  if (
    assetSubpath.includes('..') ||
    assetSubpath.startsWith('/') ||
    (expectedSlug !== undefined && expectedSlug !== tenant.merchantSlug)
  ) {
    return terminalResponse(404, isPreview);
  }
  const match = ASSET_KEY_PATTERN.exec(assetSubpath);
  if (!match) return terminalResponse(404, isPreview);
  const relPath = match[2] ?? '';
  const explicitDigest = match[1]?.toLowerCase();
  const isHashedBundle = /^(?:client|styles)\.[a-f0-9]{12}\.(?:js|css)$/i.test(
    relPath
  );
  // Compiler emits 12-hex content hashes on `client.<hash>.js` and `styles.<hash>.css`,
  // plus 64-hex build-digest prefixes on declared assets; generalize immutable cache
  // classification to any 8..64-hex content-hashed static asset filename while keeping
  // unhashed relative aliases (`client.js`, `logo.png`) on `max-age=0, must-revalidate`.
  const isContentHashedFilename =
    /(?:^|\/)[a-z0-9_-]+\.[a-f0-9]{8,64}\.(?:js|mjs|css|woff2?|png|jpe?g|webp|avif|svg)$/i.test(
      relPath
    );
  const isContentAddressed =
    explicitDigest !== undefined || isHashedBundle || isContentHashedFilename;
  // Production hosts only serve explicit 64-hex build digests matching the promoted
  // `tenant.buildDigest` (or `tenant.previousBuildDigest` during an in-flight forward cutover);
  // preview assets are staged under an isolated `previews/releases/<merchantId>/<digest>/assets`
  // prefix so R2 lifecycle rules can reap expired previews independently of production assets.
  const digest = explicitDigest ?? tenant.buildDigest;
  if (
    explicitDigest !== undefined &&
    explicitDigest !== tenant.buildDigest &&
    (isPreview || explicitDigest !== tenant.previousBuildDigest)
  ) {
    return terminalResponse(404, isPreview);
  }
  const cacheControl = isPreview
    ? 'private, no-store'
    : isContentAddressed
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=0, must-revalidate';
  const r2Key = isPreview
    ? `previews/releases/${tenant.merchantId.toLowerCase()}/${digest.toLowerCase()}/assets/${relPath}`
    : `releases/${tenant.merchantId}/${digest}/assets/${relPath}`;
  const bundleFallbackKey =
    !isPreview &&
    explicitDigest === undefined &&
    isHashedBundle &&
    tenant.previousBuildDigest
      ? `releases/${tenant.merchantId}/${tenant.previousBuildDigest}/assets/${relPath}`
      : null;
  const makeAssetHeaders = (
    meta?: AssetHttpMetadata,
    size?: number
  ): Headers => {
    const h = new Headers({
      'access-control-allow-origin': '*',
      'cache-control': cacheControl,
      'content-security-policy':
        "default-src 'none'; sandbox; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
    });
    if (size !== undefined) h.set('content-length', String(size));
    h.set('content-type', sanitizeAssetContentType(meta?.contentType));
    if (isPreview) h.set('x-robots-tag', 'noindex, nofollow');
    return h;
  };
  if (method === 'HEAD') {
    const head =
      (await bucket.head(r2Key)) ??
      (bundleFallbackKey ? await bucket.head(bundleFallbackKey) : null);
    return head
      ? new Response(null, {
          status: 200,
          headers: makeAssetHeaders(head.httpMetadata, head.size),
        })
      : terminalResponse(404, isPreview);
  }
  const obj =
    (await bucket.get(r2Key)) ??
    (bundleFallbackKey ? await bucket.get(bundleFallbackKey) : null);
  return obj
    ? new Response(obj.body, {
        status: 200,
        headers: makeAssetHeaders(obj.httpMetadata),
      })
    : terminalResponse(404, isPreview);
}
