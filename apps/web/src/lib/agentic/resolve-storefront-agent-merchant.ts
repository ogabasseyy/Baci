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

/**
 * Returns true for platform hosts (root domain, localhost, and `*.vercel.app`
 * preview deployments). Preview deployments carry no tenant identity in `Host`
 * and are strictly platform-only on agent-discovery endpoints; storefront
 * tenant discovery and `allow_agent_discovery` opt-out apply exclusively on
 * tenant subdomains and custom domains.
 */
export function isPlatformAgentHost(
  hostname: string,
  rootDomain: string
): boolean {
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

/**
 * Extracts the normalized request hostname strictly from the authoritative
 * `Host` header (or request URL host). Never trusts client-spoofable
 * `x-forwarded-host`.
 */
export function getAgentRequestHostname(request: Request): string {
  return normalizeAgentRequestHostname(getRequestHost(request));
}

/**
 * Extracts a validated numeric port (1..65535) from the first comma-separated
 * entry of the authoritative request `Host` header (or request URL host).
 */
export function getAgentRequestPort(request: Request): string | undefined {
  const firstHostEntry = getRequestHost(request).split(',')[0]?.trim() ?? '';
  const withoutScheme = firstHostEntry
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
  const portMatch = /:(\d{1,5})$/.exec(withoutScheme);
  if (!portMatch) {
    return undefined;
  }
  const parsedPort = Number(portMatch[1]);
  return Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
    ? portMatch[1]
    : undefined;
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
  hostname: string
): string[] {
  const candidates: string[] = [];

  // Vercel preview hosts carry no tenant identity in Host and are strictly
  // platform-only on agent-discovery surfaces.
  if (hostname.endsWith('.vercel.app')) {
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
 * every host, including `*.vercel.app` preview deployments) and records
 * `isStorefrontHost` and `lookupFailed` so discovery surfaces fail closed on
 * storefront hosts.
 */
export async function resolveStorefrontAgentMerchant(
  request: Request
): Promise<ResolvedStorefrontAgentContext> {
  const rootDomain = (
    process.env.NEXT_PUBLIC_ROOT_DOMAIN || DEFAULT_ROOT_DOMAIN
  ).toLowerCase();
  const hostname = getAgentRequestHostname(request);
  const isStorefrontHost = !isPlatformAgentHost(hostname, rootDomain);
  const candidates = isStorefrontHost
    ? collectCandidateIdentifiers(request, rootDomain, hostname)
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
      // Keep lookupFailed=true unless a later candidate resolves a merchant:
      // if the primary apex lookup throws transiently and a www.* fallback
      // misses, the storefront may still exist and must fail closed with 503.
      lookupFailed = true;
    }
  }

  const isOgabasseyHost = merchant
    ? merchant.slug?.toLowerCase() === 'ogabassey'
    : isOgabasseyAgentHostname(hostname);

  return {
    hostname,
    isOgabasseyHost,
    isStorefrontHost,
    lookupFailed,
    merchant,
  };
}
