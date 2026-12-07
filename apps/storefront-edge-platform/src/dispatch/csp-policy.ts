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
  const isolatedCatalog = `https://${options.merchantSlug}.${options.isolatedStoreDomain}/_baci/catalog`;
  const reqOriginCatalog = `${new URL(options.requestOrigin).origin}/_baci/catalog`;
  const connectSrc = Array.from(
    new Set([
      "'self'",
      `https://api.${options.platformRootDomain}`,
      isolatedCatalog,
      reqOriginCatalog,
      ...connectAllowed,
    ])
  ).join(' ');

  const frameAncestors = Array.from(
    new Set([
      `https://${options.platformRootDomain}`,
      ...(options.frameAncestorOrigins ?? []).flatMap((raw) => {
        try {
          const u = new URL(raw);
          return u.protocol === 'https:' ? [u.origin.toLowerCase()] : [];
        } catch {
          return [];
        }
      }),
    ])
  ).join(' ');

  // style-src 'unsafe-inline' is intentionally aligned with @baci/storefront-compiler
  // (apps/storefront-compiler/src/compiler/csp-header.ts) so merchant CSS custom-property
  // tokens (var(--theme-primary), etc.) render safely while script-src/worker-src stay locked.
  return [
    "default-src 'none'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${imgSrc}`,
    "font-src 'self'",
    `connect-src ${connectSrc}`,
    "form-action 'none'",
    `frame-ancestors ${frameAncestors}`,
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
  ].join('; ');
}

export function applyGovernedOriginResponseHeaders(
  originResponse: Response,
  options: {
    cspHeader: string;
    isPreview: boolean;
  }
): Response {
  const isHtml = (originResponse.headers.get('content-type') ?? '')
    .toLowerCase()
    .startsWith('text/html');
  const upstreamCsp =
    originResponse.headers.get('content-security-policy')?.trim() ?? '';
  const hasSafeOriginHtmlCsp =
    isHtml &&
    upstreamCsp.length > 0 &&
    !/default-src\s+\*|'unsafe-eval'/i.test(upstreamCsp);
  const effectiveCsp = hasSafeOriginHtmlCsp
    ? /\bworker-src\b/i.test(upstreamCsp)
      ? upstreamCsp
      : `${upstreamCsp}; worker-src 'none'`
    : options.cspHeader;
  return applyGovernedWorkerResponseHeaders(originResponse, {
    cspHeader: effectiveCsp,
    isPreview: options.isPreview,
  });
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
