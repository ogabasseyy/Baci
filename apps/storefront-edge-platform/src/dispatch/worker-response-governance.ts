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

export function applyGovernedWorkerResponseHeaders(
  workerResponse: Response,
  options: {
    cspHeader: string;
    isPreview: boolean;
    preserveTrustedCacheControl?: boolean;
  }
): Response {
  const hadSetCookie = workerResponse.headers.has('set-cookie');
  const upstreamCache = workerResponse.headers.get('cache-control');
  const headers = new Headers(workerResponse.headers);
  headers.delete('set-cookie');
  headers.delete('service-worker-allowed');
  headers.set('content-security-policy', options.cspHeader);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  if (options.isPreview) {
    headers.set('x-robots-tag', 'noindex, nofollow');
    headers.set('cache-control', 'private, no-store');
  } else if (
    !options.preserveTrustedCacheControl ||
    hadSetCookie ||
    !isSafePublicCacheControl(upstreamCache)
  ) {
    headers.set('cache-control', 'private, no-store');
  }
  return new Response(workerResponse.body, {
    status: workerResponse.status,
    statusText: workerResponse.statusText,
    headers,
  });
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
