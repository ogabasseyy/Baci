import {
  EDGE_PREVIEW_DOMAIN,
  EDGE_STOREFRONT_DOMAIN,
} from '@/lib/proxy/edge-cart-origin';
import {
  extractSubdomain,
  isValidCustomDomain,
  RESERVED_SUBDOMAINS,
  ROOT_DOMAIN,
} from '@/lib/proxy/host';

function matchesDomainOrSubdomain(hostname: string, domain: string): boolean {
  const lower = domain.toLowerCase();
  return hostname === lower || hostname.endsWith(`.${lower}`);
}

/**
 * Extracts a tenant selection hint from a cross-origin storefront `Origin`
 * header on programmatic API hosts (`api.usebaci.com`) when no explicit
 * query/body `merchantSlug` hint was supplied. Never grants authority: cart
 * proofs and merchant-bound CORS checks still verify tenant ownership.
 */
export function originMerchantHint(request: Request): string | null {
  const rawOrigin = request.headers.get('origin')?.trim();
  if (!rawOrigin || rawOrigin.toLowerCase() === 'null') {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.port !== '') {
    return null;
  }
  const hostname = parsed.hostname.replace(/\.+$/, '').toLowerCase();

  if (matchesDomainOrSubdomain(hostname, EDGE_STOREFRONT_DOMAIN)) {
    const storeSub = extractSubdomain(hostname, EDGE_STOREFRONT_DOMAIN);
    return storeSub && !RESERVED_SUBDOMAINS.has(storeSub) ? storeSub : null;
  }
  if (matchesDomainOrSubdomain(hostname, EDGE_PREVIEW_DOMAIN)) {
    const previewSub = extractSubdomain(hostname, EDGE_PREVIEW_DOMAIN);
    return previewSub &&
      !RESERVED_SUBDOMAINS.has(previewSub) &&
      !previewSub.startsWith('p-')
      ? previewSub
      : null;
  }
  if (
    matchesDomainOrSubdomain(hostname, ROOT_DOMAIN) ||
    matchesDomainOrSubdomain(hostname, 'usebaci.com')
  ) {
    return null;
  }

  if (isValidCustomDomain(hostname)) {
    return hostname.startsWith('www.')
      ? hostname.slice('www.'.length)
      : hostname;
  }
  return null;
}
