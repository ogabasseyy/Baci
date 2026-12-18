import { prefetchOgabasseyCdnDns } from '@/components/storefront/ogabassey/config/storefront-resource-hints';

/**
 * Warms DNS for the Ogabassey media CDN during the static shell flush.
 * The HTTP `Link` response header already preconnects to the CDN origin, so
 * emitting a late `ReactDOM.preconnect` here would only trigger an unused
 * preconnect warning in Lighthouse.
 */
export function OgabasseyStaticResourceHints() {
  prefetchOgabasseyCdnDns();
  return null;
}
