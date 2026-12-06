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

export function terminalResponse(
  status: 404 | 405 | 500,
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
    status === 405
      ? 'Method Not Allowed'
      : status === 500
        ? 'Internal Server Error'
        : 'Not Found';
  return new Response(body, { status, headers });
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
  const isContentAddressed =
    match[1] !== undefined ||
    /^(?:client|styles)\.[a-f0-9]{12}\.(?:js|css)$/i.test(relPath);
  const digest = (match[1] ?? tenant.buildDigest).toLowerCase();
  if (digest !== tenant.buildDigest) {
    return terminalResponse(404, isPreview);
  }
  const cacheControl = isPreview
    ? 'private, no-store'
    : isContentAddressed
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=0, must-revalidate';
  const r2Key = `releases/${tenant.merchantId}/${digest}/assets/${relPath}`;
  const makeAssetHeaders = (
    meta?: AssetHttpMetadata,
    size?: number
  ): Headers => {
    const h = new Headers({
      'cache-control': cacheControl,
      'x-content-type-options': 'nosniff',
    });
    if (size !== undefined) h.set('content-length', String(size));
    if (meta?.contentType) h.set('content-type', meta.contentType);
    if (isPreview) h.set('x-robots-tag', 'noindex, nofollow');
    return h;
  };
  if (method === 'HEAD') {
    const head = await bucket.head(r2Key);
    return head
      ? new Response(null, {
          status: 200,
          headers: makeAssetHeaders(head.httpMetadata, head.size),
        })
      : terminalResponse(404, isPreview);
  }
  const obj = await bucket.get(r2Key);
  return obj
    ? new Response(obj.body, {
        status: 200,
        headers: makeAssetHeaders(obj.httpMetadata),
      })
    : terminalResponse(404, isPreview);
}
