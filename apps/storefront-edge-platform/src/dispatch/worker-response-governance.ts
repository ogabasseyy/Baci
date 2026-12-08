import { buildEdgeStorefrontCsp } from './csp-policy';
import { extractNextBootstrapInlineScriptHashes } from './html-script-nonce';
import type { OriginForwardedCredentials } from './request-overrides';
import type { TenantEdgeDescriptor } from './tenant-routing';

function isSafePublicCacheControl(raw: string | null): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 256 &&
    !/[\r\n\0]/.test(trimmed) &&
    /^[A-Za-z0-9=, _"-]+$/.test(trimmed) &&
    /\bpublic\b/i.test(trimmed) &&
    !/\b(?:private|no-store)\b/i.test(trimmed)
  );
}

function isStaticSubresourceMimeType(contentType: string | null): boolean {
  const base = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    base === 'application/javascript' ||
    base === 'text/javascript' ||
    base === 'text/css' ||
    base.startsWith('font/') ||
    (base.startsWith('image/') && base !== 'image/svg+xml')
  );
}

export function buildSanitizedUserWorkerHeaders(
  requestHeaders: Headers,
  isBodyless: boolean
): Headers {
  const cleanHeaders = new Headers();
  const rawAccept = requestHeaders.get('accept');
  if (rawAccept && !/[\r\n\0]/.test(rawAccept)) {
    cleanHeaders.set(
      'accept',
      rawAccept.toLowerCase().includes('text/html') ? 'text/html' : '*/*'
    );
  }
  if (!isBodyless) {
    const ct = requestHeaders.get('content-type');
    if (ct && ct.length <= 256 && !/[\r\n\0]/.test(ct)) {
      cleanHeaders.set('content-type', ct);
    }
  }
  return cleanHeaders;
}

export function hasAnyForwardedOriginCredential(
  creds: OriginForwardedCredentials | null | undefined
): boolean {
  return Boolean(
    creds?.cookieHeader ||
      creds?.authorizationHeader ||
      creds?.supabaseAuthTokenHeader ||
      creds?.hasDraftCookie ||
      creds?.hasAuthSession ||
      creds?.hasOriginApiCredential
  );
}

const ALLOWED_USER_WORKER_RESPONSE_HEADERS = [
  'content-encoding',
  'content-language',
  'content-length',
  'content-type',
  'etag',
  'last-modified',
] as const;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function isSafeRelativeRedirectLocation(raw: string | null): raw is string {
  return Boolean(
    raw &&
      raw.length <= 2_048 &&
      raw.startsWith('/') &&
      !raw.startsWith('//') &&
      !raw.startsWith('/\\') &&
      !/[\r\n\0\\]/.test(raw)
  );
}

export function applyGovernedWorkerResponseHeaders(
  workerResponse: Response,
  options: {
    cspHeader: string;
    isPreview: boolean;
    preserveTrustedCacheControl?: boolean;
    allowTrustedOriginHeaders?: boolean;
  }
): Response {
  const hadSetCookie =
    workerResponse.headers.has('set-cookie') ||
    workerResponse.headers.has('set-cookie2');
  const upstreamCache = workerResponse.headers.get('cache-control');
  let status = workerResponse.status;
  let statusText = workerResponse.statusText;
  let body = workerResponse.body;
  let headers: Headers;

  if (options.allowTrustedOriginHeaders) {
    // Platform origin responses are trusted to emit first-party headers and
    // legitimate external 3xx Location redirects (e.g., hosted checkout / OAuth).
    headers = new Headers(workerResponse.headers);
    headers.delete('set-cookie');
    headers.delete('set-cookie2');
    headers.delete('service-worker-allowed');
  } else {
    headers = new Headers();
    for (const allowedName of ALLOWED_USER_WORKER_RESPONSE_HEADERS) {
      const val = workerResponse.headers.get(allowedName);
      if (val && val.length <= 1_024 && !/[\r\n\0]/.test(val)) {
        headers.set(allowedName, val);
      }
    }
    if (REDIRECT_STATUSES.has(status)) {
      const rawLoc = workerResponse.headers.get('location');
      if (isSafeRelativeRedirectLocation(rawLoc)) {
        headers.set('location', rawLoc);
      } else {
        body?.cancel().catch(() => undefined);
        body = null;
        status = 502;
        statusText = 'Bad Gateway';
        headers.delete('content-length');
        headers.delete('content-encoding');
        headers.set('content-type', 'text/plain; charset=utf-8');
      }
    }
  }

  headers.set('content-security-policy', options.cspHeader);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  if (options.isPreview) {
    headers.set('x-robots-tag', 'noindex, nofollow');
    headers.set('cache-control', 'private, no-store');
  } else if (
    options.preserveTrustedCacheControl &&
    !hadSetCookie &&
    isSafePublicCacheControl(upstreamCache)
  ) {
    headers.set('cache-control', upstreamCache?.trim() ?? 'private, no-store');
  } else {
    headers.set('cache-control', 'private, no-store');
  }
  return new Response(body, { status, statusText, headers });
}

export async function governUserWorkerExecutionResponse(options: {
  upstreamRes: Response;
  requestMethod: string;
  isPreview: boolean;
  forwardedCredentials: OriginForwardedCredentials | null;
  effectiveTenant: TenantEdgeDescriptor;
  platformRootDomain: string;
  isolatedStoreDomain: string;
  requestOrigin: string;
  baseCspHeader: string;
}): Promise<Response> {
  const { response: inspectedWorkerRes, sha256Tokens } =
    await extractNextBootstrapInlineScriptHashes(options.upstreamRes, {
      ignoreUpstreamCsp: true,
    });
  const workerCsp =
    sha256Tokens.length > 0
      ? buildEdgeStorefrontCsp({
          merchantSlug: options.effectiveTenant.merchantSlug,
          mode: options.effectiveTenant.mode,
          platformRootDomain: options.platformRootDomain,
          isolatedStoreDomain: options.isolatedStoreDomain,
          requestOrigin: options.requestOrigin,
          cspAllowlist: options.effectiveTenant.cspAllowlist,
          frameAncestorOrigins: options.effectiveTenant.frameAncestorOrigins,
          verifiedInlineHashes: sha256Tokens,
        })
      : options.baseCspHeader;
  const upperMethod = options.requestMethod.toUpperCase();
  const hasFwdCreds = hasAnyForwardedOriginCredential(
    options.forwardedCredentials
  );
  const isStaticAssetResponse =
    isStaticSubresourceMimeType(
      inspectedWorkerRes.headers.get('content-type')
    ) && !inspectedWorkerRes.headers.has('vary');
  return applyGovernedWorkerResponseHeaders(inspectedWorkerRes, {
    cspHeader: workerCsp,
    isPreview: options.isPreview,
    preserveTrustedCacheControl:
      (upperMethod === 'GET' || upperMethod === 'HEAD') &&
      !options.isPreview &&
      !hasFwdCreds &&
      isStaticAssetResponse,
  });
}
