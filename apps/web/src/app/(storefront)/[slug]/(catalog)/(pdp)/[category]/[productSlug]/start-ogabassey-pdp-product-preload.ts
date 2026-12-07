import { OGABASSEY_DOMAIN } from '@/config/ogabassey';
import {
  type CachedProductLcpHint,
  getCachedProductLcpHint,
  sanitizeLookupLogValue,
} from '@/lib/cached-data';
import { getKnownOgaBasseyMerchantId } from '@/lib/ogabassey-route-identity';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';

export interface StartedKnownOgaBasseyPdpProductPreload {
  isKnownOgaBasseyCustomDomain: boolean;
  knownOgaBasseyImageLcpHintPromise: Promise<CachedProductLcpHint | null> | null;
  productSlug: string;
}

/**
 * Starts the variant-aware LCP hint lookup early on known OgaBassey custom-domain
 * PDP routes while preserving bounded-key slug safety before route control resolves.
 */
export function startKnownOgaBasseyPdpProductPreload(
  storeSlug: string,
  productSlug: string
): StartedKnownOgaBasseyPdpProductPreload {
  const knownOgaBasseyMerchantId = getKnownOgaBasseyMerchantId(storeSlug);
  const isKnownOgaBasseyCustomDomain =
    storeSlug.trim().toLowerCase() === OGABASSEY_DOMAIN.toLowerCase();
  // The prewarm runs before route control, so it needs its own unsafe-slug
  // gate to keep unbounded bot keys out of the `'use cache'` pipeline.
  const knownOgaBasseyImageLcpHintPromise =
    knownOgaBasseyMerchantId &&
    isKnownOgaBasseyCustomDomain &&
    evaluateStorefrontSlugSafety(productSlug).safe
      ? getCachedProductLcpHint(knownOgaBasseyMerchantId, productSlug, {
          includeVariants: isKnownOgaBasseyCustomDomain,
        })
      : null;

  if (knownOgaBasseyImageLcpHintPromise) {
    void knownOgaBasseyImageLcpHintPromise.catch((error) => {
      console.warn(
        'Unable to prewarm OgaBassey PDP LCP hint:',
        sanitizeLookupLogValue(productSlug),
        error
      );
    });
  }

  return {
    isKnownOgaBasseyCustomDomain,
    knownOgaBasseyImageLcpHintPromise,
    productSlug,
  };
}
