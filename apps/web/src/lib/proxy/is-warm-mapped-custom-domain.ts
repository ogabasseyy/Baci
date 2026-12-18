import { warmCartCorsCustomDomains } from '@/lib/cart/warm-cart-cors-custom-domains';
import * as reverseDomainCacheModule from '@/lib/reverse-domain-cache';

const DB_POSITIVE_TTL_MS = 300_000;

/**
 * Synchronous, zero-I/O check returning true only when `hostname` (or its bare
 * apex when `www.`-prefixed) already has a live positive custom-domain mapping
 * in memory and has not been marked unmapped.
 */
export function isWarmMappedCustomDomain(hostname: string): boolean {
  const exact = hostname.trim().toLowerCase().replace(/\.+$/, '');
  const bare = exact.startsWith('www.') ? exact.slice('www.'.length) : exact;
  if (
    !bare ||
    reverseDomainCacheModule.isRecentlyUnmappedCustomDomain(exact) ||
    reverseDomainCacheModule.isRecentlyUnmappedCustomDomain(bare)
  ) {
    return false;
  }
  const warmBare = warmCartCorsCustomDomains.get(bare);
  if (warmBare.hit && warmBare.value) {
    return true;
  }
  const warmExact = warmCartCorsCustomDomains.get(exact);
  if (warmExact.hit && warmExact.value) {
    return true;
  }
  const map =
    'reverseDomainCache' in reverseDomainCacheModule
      ? reverseDomainCacheModule.reverseDomainCache
      : undefined;
  const cached = map?.get(bare) ?? map?.get(exact);
  return Boolean(
    cached?.slug && Date.now() - cached.timestamp < DB_POSITIVE_TTL_MS
  );
}
