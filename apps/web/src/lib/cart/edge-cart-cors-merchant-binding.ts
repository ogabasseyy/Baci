import {
  EDGE_PREVIEW_DOMAIN,
  EDGE_STOREFRONT_DOMAIN,
} from '@/lib/proxy/edge-cart-origin';
import { extractSubdomain, RESERVED_SUBDOMAINS } from '@/lib/proxy/host';
import type { CartRequestOriginClassification } from './edge-cart-cors-origin';
import { extractPreviewMerchantUuid } from './extract-preview-merchant-uuid';
import type { CartRouteMerchant } from './merchant-resolution-types';
import { warmCartCorsCustomDomains } from './warm-cart-cors-custom-domains';

function stripLeadingWww(hostname: string): string {
  return hostname.startsWith('www.') ? hostname.slice('www.'.length) : hostname;
}

function matchesMerchantDirectly(
  originInfo: Extract<
    CartRequestOriginClassification,
    { kind: 'cross-origin' }
  >,
  merchant: CartRouteMerchant,
  options?: {
    environment?: string;
    matchedAliasSlug?: string | null;
  }
): boolean {
  const env = options?.environment ?? process.env.NODE_ENV;
  const slug = merchant.slug.toLowerCase();
  const aliasSlug = options?.matchedAliasSlug?.trim().toLowerCase() || null;

  if (originInfo.protocol === 'https:' && originInfo.port === '') {
    const storeSub = extractSubdomain(
      originInfo.hostname,
      EDGE_STOREFRONT_DOMAIN
    );
    if (storeSub && !RESERVED_SUBDOMAINS.has(storeSub)) {
      return (
        storeSub === slug || (aliasSlug !== null && storeSub === aliasSlug)
      );
    }

    const previewSub = extractSubdomain(
      originInfo.hostname,
      EDGE_PREVIEW_DOMAIN
    );
    if (previewSub && !RESERVED_SUBDOMAINS.has(previewSub)) {
      const previewUuid = extractPreviewMerchantUuid(previewSub);
      if (previewUuid) {
        return previewUuid === merchant.id.toLowerCase();
      }
      if (!previewSub.startsWith('p-')) {
        return previewSub === slug;
      }
      return false;
    }

    const customDomain = merchant.customDomain?.trim().toLowerCase();
    if (customDomain) {
      const bareCustomDomain = stripLeadingWww(customDomain);
      if (stripLeadingWww(originInfo.hostname) === bareCustomDomain) {
        warmCartCorsCustomDomains.setPositive(bareCustomDomain, slug);
        return true;
      }
      return false;
    }
  }

  if (env !== 'production') {
    return (
      originInfo.hostname === 'localhost' ||
      originInfo.hostname === '127.0.0.1' ||
      originInfo.hostname === `${slug}.localhost`
    );
  }
  return false;
}

export async function isCartCorsOriginBoundToMerchant(
  originInfo: Extract<
    CartRequestOriginClassification,
    { kind: 'cross-origin' }
  >,
  merchant: CartRouteMerchant,
  options?: {
    environment?: string;
    matchedAliasSlug?: string | null;
    resolveAlias?: (slug: string) => Promise<string | null>;
  }
): Promise<boolean> {
  if (matchesMerchantDirectly(originInfo, merchant, options)) {
    return true;
  }
  if (
    !options?.resolveAlias ||
    originInfo.protocol !== 'https:' ||
    originInfo.port !== ''
  ) {
    return false;
  }
  const storeSub = extractSubdomain(
    originInfo.hostname,
    EDGE_STOREFRONT_DOMAIN
  );
  if (!storeSub || RESERVED_SUBDOMAINS.has(storeSub)) {
    return false;
  }
  const aliased = await options.resolveAlias(storeSub);
  return aliased?.toLowerCase() === merchant.slug.toLowerCase();
}
