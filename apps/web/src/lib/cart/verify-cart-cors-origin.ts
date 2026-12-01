import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createAnonClient } from '@/lib/supabase/anon';
import { requestUsesSharedPlatformHost } from './body-proof-host';
import { isCartCorsOriginBoundToMerchant } from './edge-cart-cors-merchant-binding';
import { classifyCartRequestOrigin } from './edge-cart-cors-origin';
import { resolvePublished } from './merchant-resolution';
import type { CartRouteMerchant } from './merchant-resolution-types';

async function defaultResolveCustomDomainMerchantId(
  bareDomain: string
): Promise<string | null> {
  try {
    const resolved = await resolvePublished(
      createAnonClient(),
      bareDomain,
      false
    );
    if (!resolved.ok) return null;
    const matchedDomain = resolved.merchant.customDomain
      ?.trim()
      .toLowerCase()
      .replace(/^www\./, '');
    return matchedDomain === bareDomain ? resolved.merchant.id : null;
  } catch {
    return null;
  }
}

export async function resolveVerifiedCartCorsOrigin(
  request: Request,
  merchant: CartRouteMerchant,
  options?: {
    environment?: string;
    matchedAliasSlug?: string | null;
    resolveAlias?: (slug: string) => Promise<string | null>;
    resolveCustomDomainMerchantId?: (
      bareDomain: string
    ) => Promise<string | null>;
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
      resolveCustomDomainMerchantId:
        options?.resolveCustomDomainMerchantId ??
        defaultResolveCustomDomainMerchantId,
    }))
  ) {
    return { allowed: false };
  }
  return { allowed: true, crossOrigin: originInfo.origin };
}
