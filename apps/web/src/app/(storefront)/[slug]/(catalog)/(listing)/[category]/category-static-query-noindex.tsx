import type { ReactNode } from 'react';
import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { getIndexableRobotsMetadata } from '@/lib/seo-utils';
import { renderCategoryNotFoundContent } from './render-category-not-found-content';

/**
 * Static OgaBassey tenants keep generateMetadata searchParams-free so
 * `<meta name="description">` prerenders into `<head>`. Preserve `noindex` for
 * filtered, sorted, or non-indexable query URLs inside Suspense via React 19's
 * `<meta>` hoisting. Curated hub routes (where `trustedGraphics` is true or
 * `emitStaticQuerySeoTags` is false) manage their own metadata and are exempt.
 */
export function shouldEmitStaticCategoryQueryNoindex(
  slug: string,
  searchParams: Record<string, string | string[] | undefined>,
  options?: { enabled?: boolean; trustedGraphics?: boolean }
): boolean {
  if (
    options?.enabled === false ||
    options?.trustedGraphics === true ||
    !isOgabasseyStaticTenant(slug)
  ) {
    return false;
  }

  const robots = getIndexableRobotsMetadata(searchParams);
  return (
    typeof robots === 'object' && robots !== null && robots.index === false
  );
}

export function renderStaticCategoryQueryHeadTags({
  currentPage,
  enabled,
  paginatedCategoryUrl,
  searchParams,
  slug,
  trustedGraphics,
}: {
  currentPage: number;
  enabled: boolean;
  paginatedCategoryUrl: string;
  searchParams: Record<string, string | string[] | undefined>;
  slug: string;
  trustedGraphics: boolean;
}): ReactNode {
  if (!enabled || trustedGraphics || !isOgabasseyStaticTenant(slug)) {
    return null;
  }

  const shouldNoindex = shouldEmitStaticCategoryQueryNoindex(
    slug,
    searchParams,
    { enabled, trustedGraphics }
  );

  return (
    <>
      {shouldNoindex ? <meta content="noindex, follow" name="robots" /> : null}
      {!shouldNoindex && currentPage > 1 ? (
        <link href={paginatedCategoryUrl} rel="canonical" />
      ) : null}
    </>
  );
}

export function withStaticCategoryNoindexMeta(
  slug: string,
  content: ReactNode,
  enabled = true
): ReactNode {
  if (!enabled || !isOgabasseyStaticTenant(slug)) {
    return content;
  }

  return (
    <>
      <meta content="noindex, follow" name="robots" />
      {content}
    </>
  );
}

/**
 * Static OgaBassey `[category]` routes keep `generateMetadata`
 * searchParams-free so `<head>` prerenders into the static 200 PPR shell before
 * `<Suspense>` reads `?page=`. Invalid or out-of-range pagination on those
 * routes renders a missing-page shell with a hoisted `noindex, follow` meta tag
 * instead of throwing `notFound()` after headers have flushed. Dynamic tenants
 * and curated hubs await `searchParams` before headers flush and return a true
 * HTTP 404.
 */
export function shouldUseStaticCategoryPaginationSoftNotFound(
  slug: string,
  options: { enabled: boolean; trustedGraphics?: boolean }
): boolean {
  return (
    options.enabled &&
    options.trustedGraphics !== true &&
    isOgabasseyStaticTenant(slug)
  );
}

export function renderMissingCategoryPageContent(
  slug: string,
  emitStaticNoindex: boolean
): ReactNode {
  return withStaticCategoryNoindexMeta(
    slug,
    renderCategoryNotFoundContent({
      slug,
      title: 'Category page not found',
      message: 'This category page is unavailable or has moved.',
    }),
    emitStaticNoindex
  );
}
