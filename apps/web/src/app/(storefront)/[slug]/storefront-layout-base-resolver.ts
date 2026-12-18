import { isValidMerchantIdentifier } from '@/lib/validation';
import { getStorefrontShellSnapshotBase } from './storefront-shell-snapshot';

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
