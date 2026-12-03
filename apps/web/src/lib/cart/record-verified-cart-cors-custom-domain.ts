import { invalidateReverseDomainCacheForDomain } from '@/lib/domain-cache-simple';
import { reverseDomainCache } from '@/lib/reverse-domain-cache';
import { warmCartCorsCustomDomains } from './warm-cart-cors-custom-domains';

/**
 * Records a database-verified custom-domain -> merchant-slug mapping for
 * synchronous pre-resolution CORS admission, first clearing any stale reverse
 * negative or mismatched entries (for both bare apex and `www.`) so subsequent
 * middleware `getSlugForOriginCustomDomain` and `isWarmMappedCustomDomain`
 * checks observe the active mapping immediately after domain activation.
 */
export function recordVerifiedCartCorsCustomDomain(
  bareDomain: string,
  merchantSlug: string
): void {
  const bare = bareDomain
    .trim()
    .toLowerCase()
    .replace(/\.+$/, '')
    .replace(/^www\./, '');
  const slug = merchantSlug.trim().toLowerCase();
  if (!bare || !slug) return;

  const wwwDomain = `www.${bare}`;
  const warm = warmCartCorsCustomDomains.get(bare);
  const alreadyWarmForSlug = warm.hit && warm.value === slug;

  const bareEntry = reverseDomainCache.get(bare);
  if (
    !alreadyWarmForSlug ||
    (bareEntry !== undefined && bareEntry.slug !== slug)
  ) {
    invalidateReverseDomainCacheForDomain(bare);
  }
  const wwwEntry = reverseDomainCache.get(wwwDomain);
  if (
    !alreadyWarmForSlug ||
    (wwwEntry !== undefined && wwwEntry.slug !== slug)
  ) {
    invalidateReverseDomainCacheForDomain(wwwDomain);
  }

  warmCartCorsCustomDomains.setPositive(bare, slug);
}
