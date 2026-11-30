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
import { extractPreviewMerchantUuid } from './extract-preview-merchant-uuid';

function matchesDomainOrSubdomain(hostname: string, domain: string): boolean {
  const lower = domain.toLowerCase();
  return hostname === lower || hostname.endsWith(`.${lower}`);
}

function parseHttpsDefaultPortOriginHostname(request: Request): string | null {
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
  return parsed.hostname.replace(/\.+$/, '').toLowerCase();
}

export function previewOriginMerchantUuid(request: Request): string | null {
  const hostname = parseHttpsDefaultPortOriginHostname(request);
  if (!hostname || !matchesDomainOrSubdomain(hostname, EDGE_PREVIEW_DOMAIN)) {
    return null;
  }
  const previewSub = extractSubdomain(hostname, EDGE_PREVIEW_DOMAIN);
  if (!previewSub || RESERVED_SUBDOMAINS.has(previewSub)) {
    return null;
  }
  return extractPreviewMerchantUuid(previewSub);
}

/**
 * Extracts a tenant selection hint from a cross-origin storefront `Origin`
 * header on programmatic API hosts (`api.usebaci.com`) when no explicit
 * query/body `merchantSlug` hint was supplied. Never grants authority: cart
 * proofs and merchant-bound CORS checks still verify tenant ownership.
 */
export function originMerchantHint(request: Request): string | null {
  const hostname = parseHttpsDefaultPortOriginHostname(request);
  if (!hostname) {
    return null;
  }

  if (matchesDomainOrSubdomain(hostname, EDGE_STOREFRONT_DOMAIN)) {
    const storeSub = extractSubdomain(hostname, EDGE_STOREFRONT_DOMAIN);
    return storeSub && !RESERVED_SUBDOMAINS.has(storeSub) ? storeSub : null;
  }
  if (matchesDomainOrSubdomain(hostname, EDGE_PREVIEW_DOMAIN)) {
    const previewSub = extractSubdomain(hostname, EDGE_PREVIEW_DOMAIN);
    if (!previewSub || RESERVED_SUBDOMAINS.has(previewSub)) {
      return null;
    }
    const previewUuid = extractPreviewMerchantUuid(previewSub);
    if (previewUuid) {
      return previewUuid;
    }
    return previewSub.startsWith('p-') ? null : previewSub;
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
