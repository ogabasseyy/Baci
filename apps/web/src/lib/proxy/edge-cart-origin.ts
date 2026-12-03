import { extractSubdomain, RESERVED_SUBDOMAINS } from './host';

export const EDGE_STOREFRONT_DOMAIN = 'mybaci.store';
export const EDGE_PREVIEW_DOMAIN = 'baci-preview.com';

export const EDGE_CART_CORS_API_PATHS: ReadonlySet<string> = new Set([
  '/api/storefront/cart',
  '/api/storefront/cart/bootstrap',
  '/api/storefront/cart/commands',
  '/api/storefront/cart/handoff',
]);

/**
 * Synchronous structural admission for isolated edge storefront origins
 * (`https://<slug>.mybaci.store` and `https://<preview>.baci-preview.com`)
 * calling the four cookieless cross-origin cart endpoints. Tenant-level
 * binding (`Origin` vs resolved merchant) is enforced inside each cart route.
 */
export function isAllowedEdgeCartOriginShape(
  origin: string,
  pathname: string
): boolean {
  if (!EDGE_CART_CORS_API_PATHS.has(pathname)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.port !== '') {
    return false;
  }
  const hostname = parsed.hostname.replace(/\.+$/, '').toLowerCase();
  const storeSubdomain = extractSubdomain(hostname, EDGE_STOREFRONT_DOMAIN);
  if (storeSubdomain && !RESERVED_SUBDOMAINS.has(storeSubdomain)) {
    return true;
  }
  const previewSubdomain = extractSubdomain(hostname, EDGE_PREVIEW_DOMAIN);
  if (previewSubdomain && !RESERVED_SUBDOMAINS.has(previewSubdomain)) {
    return true;
  }
  return false;
}
