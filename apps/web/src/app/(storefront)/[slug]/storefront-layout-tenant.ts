import { notFound } from 'next/navigation';
import { resolveOgabasseyHomeHeroShell } from '@/app/(storefront)/ogabassey/ogabassey-home-hero-shell-data';
import {
  clearSettledCanonicalOgabasseyHomeState,
  getSettledCanonicalOgabasseyHomeStateBox,
  isStorefrontHomeRequest,
  recordSettledCanonicalOgabasseyHomeState,
  settleCanonicalOgabasseyHomeMerchant,
} from '@/app/(storefront)/ogabassey/ogabassey-home-settled-state';
import { resolveStorefrontAppearance } from '@/components/storefront/storefront-appearance';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { getStorefrontNavigationCategories } from '@/lib/cached-categories';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { isValidMerchantIdentifier } from '@/lib/validation';
import {
  isOgabasseyCanonicalDomainSlug,
  isOgabasseyHomeIdentifier,
} from './(home)/is-ogabassey-home-identifier';
import {
  getStorefrontShellSnapshot,
  getStorefrontShellSnapshotBase,
} from './storefront-shell-snapshot';

export type StorefrontLayoutBaseResolution =
  | {
      valid: false;
      slug: string;
      shellSnapshotBase: null;
    }
  | {
      valid: true;
      slug: string;
      shellSnapshotBase: Awaited<
        ReturnType<typeof getStorefrontShellSnapshotBase>
      >;
    };

/**
 * Memoizes the per-request merchant base lookup across parallel Suspense
 * slots in StorefrontLayout.
 */
export function createStorefrontLayoutBaseResolver(
  params: Promise<{ slug: string }>
): () => Promise<StorefrontLayoutBaseResolution> {
  let basePromise: Promise<StorefrontLayoutBaseResolution> | null = null;

  return () => {
    if (!basePromise) {
      basePromise = (async () => {
        const { slug } = await params;
        if (!isValidMerchantIdentifier(slug)) {
          return {
            valid: false as const,
            slug,
            shellSnapshotBase: null,
          };
        }

        const shellSnapshotBase = await getStorefrontShellSnapshotBase(slug);
        return {
          valid: true as const,
          slug,
          shellSnapshotBase,
        };
      })();
    }

    return basePromise;
  };
}

/**
 * Resolves the storefront tenant snapshot, publication state, and canonical
 * OgaBassey home cache state for layout rendering and streaming bridges.
 */
export async function resolveStorefrontLayoutTenant(
  params: Promise<{ slug: string }>,
  resolveLayoutBase = createStorefrontLayoutBaseResolver(params)
) {
  const isHomeRequestBeforeSlug = isStorefrontHomeRequest();
  const settledStateBox = isHomeRequestBeforeSlug
    ? getSettledCanonicalOgabasseyHomeStateBox(params)
    : null;
  const baseResolutionPromise = resolveLayoutBase();
  const { slug } = await params;

  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

  const appearance = resolveStorefrontAppearance(slug);

  const isCanonicalOgabasseyDomain = isOgabasseyCanonicalDomainSlug(slug);
  const isHomeRequest =
    isCanonicalOgabasseyDomain &&
    (isHomeRequestBeforeSlug || isStorefrontHomeRequest());
  if (!isHomeRequest) {
    clearSettledCanonicalOgabasseyHomeState();
  }
  const activeSettledStateBox = isHomeRequest
    ? (settledStateBox ?? getSettledCanonicalOgabasseyHomeStateBox(params))
    : null;
  const canonicalHomeHeroShellPromise = isHomeRequest
    ? resolveOgabasseyHomeHeroShell()
    : null;
  const canonicalHomeMerchantPromise = isHomeRequest
    ? settleCanonicalOgabasseyHomeMerchant(getRequestScopedMerchant(slug))
    : null;

  // Start the merchant read and, for the known OgaBassey home tenant, the
  // navigation read together: the merchant id is a committed constant, so
  // the categories fetch need not wait for merchant resolution. Same cache
  // key as the snapshot's own call, so a match dedupes to one fetch; the
  // snapshot revalidates the id before adopting the early result.
  const eagerCategories = isOgabasseyHomeIdentifier(slug)
    ? {
        merchantId: OGABASSEY_MERCHANT_ID,
        categories: getStorefrontNavigationCategories(OGABASSEY_MERCHANT_ID),
      }
    : null;
  const { shellSnapshotBase } = await baseResolutionPromise;

  if (!shellSnapshotBase) {
    notFound();
  }

  const isDevelopment = process.env.NODE_ENV === 'development';
  if (!shellSnapshotBase.merchant.is_published && !isDevelopment) {
    return {
      kind: 'unpublished' as const,
      appearance,
      businessName: shellSnapshotBase.merchant.business_name,
    };
  }

  const shellSnapshot = await getStorefrontShellSnapshot(
    shellSnapshotBase,
    eagerCategories
  );

  if (!shellSnapshot) {
    notFound();
  }

  if (isHomeRequest && activeSettledStateBox) {
    const [heroShell, resolvedMerchant] = await Promise.all([
      canonicalHomeHeroShellPromise,
      canonicalHomeMerchantPromise,
    ]);
    recordSettledCanonicalOgabasseyHomeState({
      box: activeSettledStateBox,
      heroShell: heroShell ?? null,
      merchant: resolvedMerchant ?? null,
      params,
      shareAcrossRequestTree: true,
      slug,
    });
  }

  return {
    kind: 'ready' as const,
    appearance,
    shellSnapshot,
  };
}
