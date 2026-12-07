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

export function isPlatformAgentHost(
  hostname: string,
  rootDomain: string,
  requestHeaders?: Headers
): boolean {
  if (
    requestHeaders?.get('x-merchant-slug') ||
    requestHeaders?.get('x-custom-domain')
  ) {
    return false;
  }

  const normalizedHost = normalizeAgentRequestHostname(hostname);
  const normalizedRoot = normalizeAgentRequestHostname(
    rootDomain || DEFAULT_ROOT_DOMAIN
  );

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

export function getAgentRequestHostname(request: Request): string {
  const forwardedHost = request.headers
    .get('x-forwarded-host')
    ?.split(',')[0]
    ?.trim();
  const rawHost = forwardedHost || getRequestHost(request);
  return normalizeAgentRequestHostname(rawHost);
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
  rootDomain: string
): string[] {
  const candidates: string[] = [];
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

  const forwardedHost = request.headers
    .get('x-forwarded-host')
    ?.split(',')[0]
    ?.trim();
  const hostRequest =
    forwardedHost && !request.headers.get('host')
      ? new Request(request.url, {
          headers: new Headers([['host', forwardedHost]]),
        })
      : request;

  for (const identifier of resolveStorefrontRouteIdentifiers({
    request: hostRequest,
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
 * Records `isStorefrontHost` and `lookupFailed` so discovery surfaces fail
 * closed on storefront hosts whenever tenant resolution fails or no tenant
 * matches — preventing an opted-out merchant from becoming discoverable during
 * a transient lookup error.
 */
export async function resolveStorefrontAgentMerchant(
  request: Request
): Promise<ResolvedStorefrontAgentContext> {
  const rootDomain = (
    process.env.NEXT_PUBLIC_ROOT_DOMAIN || DEFAULT_ROOT_DOMAIN
  ).toLowerCase();
  const hostname = getAgentRequestHostname(request);
  const isStorefrontHost = !isPlatformAgentHost(
    hostname,
    rootDomain,
    request.headers
  );
  const candidates = isStorefrontHost
    ? collectCandidateIdentifiers(request, rootDomain)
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

  const headerSlug = request.headers
    .get('x-merchant-slug')
    ?.trim()
    .toLowerCase();
  const headerDomain = request.headers
    .get('x-custom-domain')
    ?.trim()
    .toLowerCase();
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
