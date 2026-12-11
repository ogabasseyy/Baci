import { prefetchDNS } from 'react-dom';
import { OGABASSEY_CDN_ORIGIN } from './storefront-origins';

/** Canonical documents already preconnect via the HTTP Link header. */
export function prefetchOgabasseyCdnDns(): void {
  prefetchDNS(OGABASSEY_CDN_ORIGIN);
}
