import type { ReactNode } from 'react';
import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { getIndexableRobotsMetadata } from '@/lib/seo-utils';
import { renderCategoryNotFoundContent } from './render-category-not-found-content';

/**
 * Single source of truth for whether a `[category]` route uses a
 * searchParams-free static PPR `<head>` shell in `generateMetadata`.
 *
 * Shared by `resolveCategoryPageMetadata` and `CategoryPageContent` so static
 * metadata prerendering and `<Suspense>` query-pagination handling never
 * diverge across tenants.
 */
export function usesSearchParamsFreeCategoryMetadata(slug: string): boolean {
  return isOgabasseyStaticTenant(slug);
}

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
    !usesSearchParamsFreeCategoryMetadata(slug)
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
 * Routes whose `generateMetadata` skips `searchParams` to prerender the static
 * 200 PPR `<head>` shell (`hasSearchParamsFreeMetadata: true`) cannot change
 * HTTP status after headers flush when `<Suspense>` reads an invalid or
 * out-of-range `?page=`. They render the missing-page shell with React 19's
 * hoisted `<meta name="robots" content="noindex, follow" />` (per Google
 * Search Central's "most restrictive robots directive wins" rule, `noindex`
 * overrides the prerendered shell's `index` directive). Dynamic routes and
 * curated hubs await `searchParams` before headers flush and return true 404s.
 */
export function shouldUseStaticCategoryPaginationSoftNotFound(
  slug: string,
  options: {
    enabled: boolean;
    hasSearchParamsFreeMetadata?: boolean;
    trustedGraphics?: boolean;
  }
): boolean {
  const hasSearchParamsFreeMetadata =
    options.hasSearchParamsFreeMetadata ??
    usesSearchParamsFreeCategoryMetadata(slug);
  return (
    options.enabled &&
    options.trustedGraphics !== true &&
    hasSearchParamsFreeMetadata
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
