import type { Metadata } from 'next';
import { STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM } from '@/config/storefront-metadata-cache-bots';
import { canonicalizeCategorySlug } from '@/lib/storefront-canonical-url';

export const COMPARE_CATEGORY_SLUG = 'compare';

export interface CompareIndexPageProps {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

const COMPARE_HUB_IGNORED_SEARCH_PARAM_KEYS = new Set([
  STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM,
]);

export function hasActiveCompareCategory(
  categories: {
    is_active?: boolean | null;
    slug: string | null | undefined;
  }[]
) {
  return categories.some(
    (category) =>
      category.is_active !== false &&
      canonicalizeCategorySlug(category.slug) === COMPARE_CATEGORY_SLUG
  );
}

export function buildCompareCategoryPageProps(
  slug: string,
  searchParams: CompareIndexPageProps['searchParams'] = Promise.resolve({})
) {
  return {
    params: Promise.resolve({
      slug,
      category: COMPARE_CATEGORY_SLUG,
    }),
    searchParams,
  };
}

export async function hasCompareHubSearchParams(
  searchParams: CompareIndexPageProps['searchParams']
) {
  const resolvedSearchParams = await (searchParams ?? Promise.resolve({}));
  return Object.keys(resolvedSearchParams).some(
    (key) => !COMPARE_HUB_IGNORED_SEARCH_PARAM_KEYS.has(key)
  );
}

export function buildCompareNotFoundMetadata(): Metadata {
  const title = 'Compare products page not found';
  const description = 'This compare products page is unavailable or has moved.';

  return {
    title,
    description,
    alternates: null,
    robots: { index: false, follow: true },
    openGraph: {
      title,
      description,
    },
    twitter: {
      card: 'summary',
      title,
      description,
    },
  };
}
