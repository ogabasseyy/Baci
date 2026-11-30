import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { requestUsesSharedPlatformHost } from './body-proof-host';
import { isCartCorsOriginBoundToMerchant } from './edge-cart-cors-merchant-binding';
import { classifyCartRequestOrigin } from './edge-cart-cors-origin';
import type { CartRouteMerchant } from './merchant-resolution-types';

export async function resolveVerifiedCartCorsOrigin(
  request: Request,
  merchant: CartRouteMerchant,
  options?: {
    environment?: string;
    matchedAliasSlug?: string | null;
    resolveAlias?: (slug: string) => Promise<string | null>;
  }
): Promise<{ allowed: true; crossOrigin: string | null } | { allowed: false }> {
  const originInfo = classifyCartRequestOrigin(request);
  if (originInfo.kind === 'none' || originInfo.kind === 'same-origin') {
    return { allowed: true, crossOrigin: null };
  }
  if (
    originInfo.kind === 'invalid' ||
    !requestUsesSharedPlatformHost(request, undefined, options?.environment) ||
    !(await isCartCorsOriginBoundToMerchant(originInfo, merchant, {
      ...options,
      matchedAliasSlug: options?.matchedAliasSlug ?? merchant.matchedAliasSlug,
      resolveAlias: options?.resolveAlias ?? getCurrentSlugForAlias,
    }))
  ) {
    return { allowed: false };
  }
  return { allowed: true, crossOrigin: originInfo.origin };
}
