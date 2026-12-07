import type { CachedMerchant } from '@/lib/cached-data';
import { getMerchantByIdentifierOrAlias } from '@/lib/get-merchant-by-identifier-or-alias';
import {
  getRequestHost,
  resolveStorefrontRouteIdentifiers,
  stripPort,
} from '@/lib/storefront-host';
import { RouteIdentifierSchema } from '@/schemas/route-identifier';

const DEFAULT_ROOT_DOMAIN = 'usebaci.com';

export interface ResolvedStorefrontAgentContext {
  hostname: string;
  isOgabasseyHost: boolean;
  isStorefrontHost: boolean;
  lookupFailed: boolean;
  merchant: CachedMerchant | null;
}

export interface ResolveStorefrontAgentMerchantOptions {
  /**
   * Only enable on routes guaranteed to run behind `proxy.ts` (which strips
   * external `x-merchant-slug` / `x-custom-domain` headers via
   * `buildProxyRequestHeaders`). Never enable on proxy-bypassed `*.json`
   * routes. Even when enabled, proxy headers are only consulted on Vercel
   * preview hosts where `Host` carries no tenant identity.
   */
  trustProxyHeaders?: boolean;
}

export function isPlatformAgentHost(
  hostname: string,
  rootDomain: string,
  requestHeaders?: Headers,
  options?: ResolveStorefrontAgentMerchantOptions
): boolean {
  const normalizedHost = normalizeAgentRequestHostname(hostname);
  const normalizedRoot = normalizeAgentRequestHostname(
    rootDomain || DEFAULT_ROOT_DOMAIN
  );

  if (
    options?.trustProxyHeaders &&
    normalizedHost.endsWith('.vercel.app') &&
    (requestHeaders?.get('x-merchant-slug') ||
      requestHeaders?.get('x-custom-domain'))
  ) {
    return false;
  }

  return (
    normalizedHost === normalizedRoot ||
    normalizedHost === 'localhost' ||
    normalizedHost === '127.0.0.1' ||
    normalizedHost.endsWith('.vercel.app')
  );
}

export function normalizeAgentRequestHostname(rawHost: string): string {
  return stripPort(
    rawHost
      .split(',')[0]
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '')
      .toLowerCase()
  ).replace(/^www\./, '');
}

/**
 * Extracts the normalized request hostname strictly from the authoritative
 * `Host` header (or request URL host). Never trusts client-spoofable
 * `x-forwarded-host`.
 */
export function getAgentRequestHostname(request: Request): string {
  return normalizeAgentRequestHostname(getRequestHost(request));
}

export function isOgabasseyAgentHostname(hostname: string): boolean {
  const normalized = normalizeAgentRequestHostname(hostname);
  const rootDomain = (
    process.env.NEXT_PUBLIC_ROOT_DOMAIN || DEFAULT_ROOT_DOMAIN
  ).toLowerCase();

  return (
    normalized === 'ogabassey.com' ||
    normalized === `ogabassey.${rootDomain}` ||
    normalized === 'ogabassey.localhost'
  );
}

export function resolveStorefrontAgentDisplayName({
  merchant,
  hostname,
  fallback = 'Storefront',
}: {
  merchant?: Pick<CachedMerchant, 'business_name' | 'slug'> | null;
  hostname?: string | null;
  fallback?: string;
}): string {
  const businessName = merchant?.business_name?.trim();
  if (businessName) {
    return businessName;
  }

  if (
    merchant?.slug?.toLowerCase() === 'ogabassey' ||
    (hostname && isOgabasseyAgentHostname(hostname))
  ) {
    return 'Ogabassey';
  }

  return fallback;
}

function collectCandidateIdentifiers(
  request: Request,
  rootDomain: string,
  hostname: string,
  options?: ResolveStorefrontAgentMerchantOptions
): string[] {
  const candidates: string[] = [];

  // On Vercel preview hosts, the hostname carries no tenant identity. Only
  // consult proxy-injected headers when the caller explicitly opts in (routes
  // behind proxy.ts that strip untrusted headers), and never treat the preview
  // hostname itself as a tenant custom domain.
  if (hostname.endsWith('.vercel.app')) {
    if (!options?.trustProxyHeaders) {
      return candidates;
    }

    const headerSlug = request.headers
      .get('x-merchant-slug')
      ?.trim()
      .toLowerCase();
    const headerDomain = request.headers
      .get('x-custom-domain')
      ?.trim()
      .toLowerCase()
      .replace(/^www\./, '');

    if (headerSlug) {
      candidates.push(headerSlug);
    }
    if (headerDomain && !candidates.includes(headerDomain)) {
      candidates.push(headerDomain);
    }
    return candidates;
  }

  for (const identifier of resolveStorefrontRouteIdentifiers({
    request,
    rootDomain,
  })) {
    const normalized = identifier.trim().toLowerCase();
    if (normalized && !candidates.includes(normalized)) {
      candidates.push(normalized);
    }
  }

  return candidates;
}

/**
 * Resolves the active storefront merchant for agentic discovery endpoints
 * (`llms.txt`, `openapi.json`, `auth.md`, `/.well-known/mcp*`, agent-skills).
 * Resolves strictly from the authoritative `Host` header (ignoring spoofable
 * `x-merchant-slug`, `x-custom-domain`, and `x-forwarded-host` headers on
 * direct/proxy-bypassed routes) and records `isStorefrontHost` and
 * `lookupFailed` so discovery surfaces fail closed on storefront hosts.
 */
export async function resolveStorefrontAgentMerchant(
  request: Request,
  options?: ResolveStorefrontAgentMerchantOptions
): Promise<ResolvedStorefrontAgentContext> {
  const rootDomain = (
    process.env.NEXT_PUBLIC_ROOT_DOMAIN || DEFAULT_ROOT_DOMAIN
  ).toLowerCase();
  const hostname = getAgentRequestHostname(request);
  const isStorefrontHost = !isPlatformAgentHost(
    hostname,
    rootDomain,
    request.headers,
    options
  );
  const candidates = isStorefrontHost
    ? collectCandidateIdentifiers(request, rootDomain, hostname, options)
    : [];

  let merchant: CachedMerchant | null = null;
  let lookupFailed = false;
  for (const candidate of candidates) {
    const parsed = RouteIdentifierSchema.safeParse(candidate);
    if (!parsed.success) {
      continue;
    }

    try {
      const resolved = await getMerchantByIdentifierOrAlias(parsed.data);
      if (resolved) {
        merchant = resolved;
        lookupFailed = false;
        break;
      }
    } catch {
      lookupFailed = true;
    }
  }

  const allowPreviewProxyHeaders =
    Boolean(options?.trustProxyHeaders) && hostname.endsWith('.vercel.app');
  const headerSlug = allowPreviewProxyHeaders
    ? request.headers.get('x-merchant-slug')?.trim().toLowerCase()
    : undefined;
  const headerDomain = allowPreviewProxyHeaders
    ? request.headers.get('x-custom-domain')?.trim().toLowerCase()
    : undefined;
  const isOgabasseyHost = merchant
    ? merchant.slug?.toLowerCase() === 'ogabassey'
    : isOgabasseyAgentHostname(hostname) ||
      headerSlug === 'ogabassey' ||
      (headerDomain ? isOgabasseyAgentHostname(headerDomain) : false);

  return {
    hostname,
    isOgabasseyHost,
    isStorefrontHost,
    lookupFailed,
    merchant,
  };
}
