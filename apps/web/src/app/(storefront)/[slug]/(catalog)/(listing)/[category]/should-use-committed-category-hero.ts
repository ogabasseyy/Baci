import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { parseStorefrontPageParam } from '@/lib/storefront-pagination';

/**
 * Shared predicate deciding whether `[category]/page.tsx`'s static PPR
 * `CategoryCommittedHeaderHero` owns the category H1 + lead carousel hero
 * or whether `CategoryPageContent` renders its own header hero inside Suspense.
 */
export function shouldUseCommittedCategoryHero(args: {
  slug: string;
  pageParam?: string | string[];
  graphicsParam?: string | string[];
  isCollection?: boolean;
  emitStaticQuerySeoTags?: boolean;
  trustedGraphics?: boolean;
  titleHeading?: 'h1' | 'h2';
}): boolean {
  if (
    !args.emitStaticQuerySeoTags ||
    args.trustedGraphics ||
    args.isCollection ||
    args.titleHeading === 'h2'
  ) {
    return false;
  }

  if (!isOgabasseyStaticTenant(args.slug)) {
    return false;
  }

  if (parseStorefrontPageParam(args.pageParam) !== 1) {
    return false;
  }

  const rawGraphics = Array.isArray(args.graphicsParam)
    ? args.graphicsParam.join(',')
    : (args.graphicsParam ?? '');

  return rawGraphics.trim().length === 0;
}
