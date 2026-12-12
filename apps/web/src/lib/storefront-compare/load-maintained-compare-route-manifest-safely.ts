import { getCachedMaintainedCompareRouteManifest } from './get-cached-maintained-compare-route-manifest';

/**
 * Optional-content fallback around the maintained compare-route manifest.
 * Product compare links are supplemental SEO content — a transient manifest
 * failure degrades to no approved pairs (no product compare link) instead of
 * erroring the page or emitting an unmaintained route.
 */
export async function loadMaintainedCompareRouteManifestSafely(args: {
  merchantId: string;
  categorySlug: string;
  storeSlug: string;
  storeUrl: string;
  onUnavailable?: () => void;
}): Promise<ReadonlySet<string>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let localFallback = false;
  try {
    const slugs = await Promise.race([
      getCachedMaintainedCompareRouteManifest(
        args.merchantId,
        args.categorySlug,
        args.storeSlug,
        args.storeUrl,
        () => {
          localFallback = true;
        }
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('maintained manifest timeout')),
          3_000
        );
      }),
    ]);
    if (localFallback) args.onUnavailable?.();
    return new Set(slugs);
  } catch (error) {
    console.warn('Failed to load maintained compare route manifest', {
      categorySlug: args.categorySlug,
      merchantId: args.merchantId,
      error,
    });
    args.onUnavailable?.();
    return new Set();
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
