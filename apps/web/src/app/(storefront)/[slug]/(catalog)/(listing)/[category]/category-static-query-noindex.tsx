import type { ReactNode } from 'react';
import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { getIndexableRobotsMetadata } from '@/lib/seo-utils';

/**
 * Static OgaBassey tenants keep generateMetadata searchParams-free so
 * `<meta name="description">` prerenders into `<head>`. Preserve `noindex` for
 * filtered, sorted, or non-indexable query URLs inside Suspense via React 19's
 * `<meta>` hoisting.
 */
export function shouldEmitStaticCategoryQueryNoindex(
  slug: string,
  searchParams: Record<string, string | string[] | undefined>
): boolean {
  if (!isOgabasseyStaticTenant(slug)) {
    return false;
  }

  const robots = getIndexableRobotsMetadata(searchParams);
  return (
    typeof robots === 'object' && robots !== null && robots.index === false
  );
}

export function withStaticCategoryNoindexMeta(
  slug: string,
  content: ReactNode
): ReactNode {
  if (!isOgabasseyStaticTenant(slug)) {
    return content;
  }

  return (
    <>
      <meta content="noindex, follow" name="robots" />
      {content}
    </>
  );
}
