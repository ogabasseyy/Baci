import { isSupabaseAuthCookieName } from './request-overrides';

export interface EdgeCspAllowlist {
  scriptOrigins?: readonly string[];
  connectOrigins?: readonly string[];
  imgOrigins?: readonly string[];
}

const VETTED_SCRIPT_ORIGINS = new Set([
  'https://connect.facebook.net',
  'https://www.googletagmanager.com',
  'https://analytics.tiktok.com',
]);

const VETTED_CONNECT_ORIGINS = new Set([
  'https://www.facebook.com',
  'https://www.google-analytics.com',
  'https://analytics.tiktok.com',
]);

const VETTED_IMG_ORIGINS = new Set([
  'https://cdn.usebaci.com',
  'https://images.unsplash.com',
  'https://www.facebook.com',
  'https://www.google-analytics.com',
]);

function filterVettedOrigins(
  origins: readonly string[] | undefined,
  vettedSet: ReadonlySet<string>
): string[] {
  if (!origins || origins.length === 0) return [];
  const accepted: string[] = [];
  for (const raw of origins) {
    try {
      const parsed = new URL(raw);
      if (
        parsed.protocol !== 'https:' ||
        parsed.username ||
        parsed.password ||
        parsed.pathname !== '/' ||
        parsed.search ||
        parsed.hash
      ) {
        continue;
      }
      const canonical = parsed.origin.toLowerCase();
      if (vettedSet.has(canonical) && !accepted.includes(canonical)) {
        accepted.push(canonical);
      }
    } catch {
      // Drop malformed origin entries fail-closed.
    }
  }
  return accepted;
}

export function buildEdgeStorefrontCsp(options: {
  merchantSlug: string;
  mode?: 'composable' | 'full-code';
  platformRootDomain: string;
  isolatedStoreDomain: string;
  requestOrigin: string;
  cspAllowlist?: EdgeCspAllowlist;
  frameAncestorOrigins?: readonly string[];
}): string {
  const scriptAllowed = filterVettedOrigins(
    options.cspAllowlist?.scriptOrigins,
    VETTED_SCRIPT_ORIGINS
  );
  const connectAllowed = filterVettedOrigins(
    options.cspAllowlist?.connectOrigins,
    VETTED_CONNECT_ORIGINS
  );
  const imgAllowed = filterVettedOrigins(
    options.cspAllowlist?.imgOrigins,
    VETTED_IMG_ORIGINS
  );

  const scriptSrc = ["'self'", ...scriptAllowed].join(' ');
  const imgSrc = Array.from(
    new Set(["'self'", 'https://cdn.usebaci.com', 'data:', ...imgAllowed])
  ).join(' ');
  const isolatedOrigin = `https://${options.merchantSlug}.${options.isolatedStoreDomain}`;
  const shellOrigin = `https://${options.merchantSlug}.${options.platformRootDomain}`;
  const reqOrigin = new URL(options.requestOrigin).origin;
  const connectSrc = Array.from(
    new Set([
      "'self'",
      `https://api.${options.platformRootDomain}`,
      `${isolatedOrigin}/_baci/catalog`,
      ...(options.mode === 'composable'
        ? [`${shellOrigin}/_baci/catalog`]
        : []),
      `${reqOrigin}/_baci/catalog`,
      ...connectAllowed,
    ])
  ).join(' ');

  const composableAncestors =
    options.mode === 'composable'
      ? [shellOrigin, isolatedOrigin, reqOrigin]
      : [];
  const frameAncestors = Array.from(
    new Set([
      `https://${options.platformRootDomain}`,
      ...composableAncestors,
      ...(options.frameAncestorOrigins ?? []).flatMap((raw) => {
        try {
          const u = new URL(raw);
          return u.protocol === 'https:' &&
            !u.username &&
            !u.password &&
            u.pathname === '/' &&
            !u.search &&
            !u.hash
            ? [u.origin.toLowerCase()]
            : [];
        } catch {
          return [];
        }
      }),
    ])
  ).join(' ');

  // Composable-mode documents run as opaque-origin iframes (`sandbox allow-scripts` without
  // `allow-same-origin`) inside the `<slug>.usebaci.com` shell and perform catalog/cart/nav
  // solely over `@baci/experience-sdk` MessageChannel `postMessage`; `localStorage` edge-cart
  // tokens apply only to `full-code` mode where `sandbox` is omitted.
  // `webrtc 'block'` is retained for strict parity with `@baci/storefront-compiler`
  // (`csp-header.ts`), while `connect-src` and zero-binding Worker isolation remain
  // the primary enforced network egress controls.
  return [
    "default-src 'none'",
    ...(options.mode === 'composable' ? ['sandbox allow-scripts'] : []),
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${imgSrc}`,
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    "form-action 'none'",
    `frame-ancestors ${frameAncestors}`,
    "frame-src 'none'",
    "worker-src 'none'",
    "webrtc 'block'",
    "object-src 'none'",
    "base-uri 'none'",
  ].join('; ');
}

const NONCE_TOKEN_RE = /'nonce-[A-Za-z0-9+/=_-]{2,128}'/g;

/**
 * Overwrites CSP on proxied platform-origin responses with a governed policy:
 * non-HTML responses receive `cspHeader`, while Next.js HTML documents receive
 * a strict governed document policy that extracts ONLY upstream `'nonce-...'`
 * tokens (or `'unsafe-inline'` when Next emitted inline RSC bootstrap without a
 * nonce) and never passes through wildcards (`*`) or unvetted upstream origins.
 */
function extractAllowedOriginSetCookies(headers: Headers): string[] {
  const rawList =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : headers.get('set-cookie')
        ? [headers.get('set-cookie') ?? '']
        : [];
  const accepted: string[] = [];
  for (const line of rawList) {
    if (!line || line.length > 4_096 || /[\r\n\0]/.test(line)) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const name = line.slice(0, eq).trim();
    if (
      name === '__prerender_bypass' ||
      name === '__next_preview_data' ||
      isSupabaseAuthCookieName(name)
    ) {
      accepted.push(line);
    }
  }
  return accepted;
}

export function applyGovernedOriginResponseHeaders(
  originResponse: Response,
  options: {
    cspHeader: string;
    merchantSlug: string;
    platformRootDomain: string;
    isolatedStoreDomain: string;
    previewDomain: string;
    cspAllowlist?: EdgeCspAllowlist;
    isPreview: boolean;
  }
): Response {
  const preservedSetCookies = options.isPreview
    ? []
    : extractAllowedOriginSetCookies(originResponse.headers);
  const attachOriginCookies = (governed: Response): Response => {
    if (preservedSetCookies.length > 0) {
      for (const sc of preservedSetCookies) {
        governed.headers.append('set-cookie', sc);
      }
      governed.headers.set('cache-control', 'private, no-store');
    }
    return governed;
  };
  const isHtml = (originResponse.headers.get('content-type') ?? '')
    .toLowerCase()
    .startsWith('text/html');
  if (!isHtml) {
    return attachOriginCookies(
      applyGovernedWorkerResponseHeaders(originResponse, {
        cspHeader: options.cspHeader,
        isPreview: options.isPreview,
      })
    );
  }
  const upstreamCsp =
    originResponse.headers.get('content-security-policy') ?? '';
  const scriptDirective =
    upstreamCsp
      .split(';')
      .map((d) => d.trim())
      .find((d) => d.toLowerCase().startsWith('script-src ')) ?? '';
  const nonces = Array.from(
    new Set(scriptDirective.match(NONCE_TOKEN_RE) ?? [])
  );
  const inlineTokens =
    nonces.length > 0
      ? nonces
      : scriptDirective.includes("'unsafe-inline'")
        ? ["'unsafe-inline'"]
        : [];
  const scriptAllowed = filterVettedOrigins(
    options.cspAllowlist?.scriptOrigins,
    VETTED_SCRIPT_ORIGINS
  );
  const connectAllowed = filterVettedOrigins(
    options.cspAllowlist?.connectOrigins,
    VETTED_CONNECT_ORIGINS
  );
  const imgAllowed = filterVettedOrigins(
    options.cspAllowlist?.imgOrigins,
    VETTED_IMG_ORIGINS
  );
  const governedHtmlCsp = [
    "default-src 'self'",
    `script-src ${["'self'", ...inlineTokens, ...scriptAllowed].join(' ')}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    `img-src ${["'self'", 'data:', 'blob:', 'https://cdn.usebaci.com', 'https://images.unsplash.com', ...imgAllowed].join(' ')}`,
    "font-src 'self' data: https://fonts.gstatic.com",
    `connect-src ${["'self'", `https://api.${options.platformRootDomain}`, ...connectAllowed].join(' ')}`,
    `frame-src 'self' https://${options.merchantSlug}.${options.isolatedStoreDomain} https://*.${options.previewDomain}`,
    `frame-ancestors 'self' https://${options.platformRootDomain}`,
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; ');
  return attachOriginCookies(
    applyGovernedWorkerResponseHeaders(originResponse, {
      cspHeader: governedHtmlCsp,
      isPreview: options.isPreview,
    })
  );
}

export function applyGovernedWorkerResponseHeaders(
  workerResponse: Response,
  options: {
    cspHeader: string;
    isPreview: boolean;
  }
): Response {
  const headers = new Headers(workerResponse.headers);
  headers.delete('set-cookie');
  headers.delete('service-worker-allowed');
  headers.set('content-security-policy', options.cspHeader);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  if (options.isPreview) {
    headers.set('x-robots-tag', 'noindex, nofollow');
    headers.set('cache-control', 'private, no-store');
  }
  return new Response(workerResponse.body, {
    status: workerResponse.status,
    statusText: workerResponse.statusText,
    headers,
  });
}
