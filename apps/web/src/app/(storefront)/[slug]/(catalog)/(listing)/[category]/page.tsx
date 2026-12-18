import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { StorefrontRouteAppearance } from '@/app/(storefront)/storefront-route-appearance';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import { CategoryCommittedHeaderHero } from './category-committed-header-hero';
import { CategoryLeadImagePreload } from './category-lead-image-preload';
import { CategoryListingFilteredMarker } from './category-listing-filtered-marker';
import { CategoryListingStreamFallback } from './category-listing-stream-fallback';
import { CategoryPageContent } from './category-page-content';
import {
  type CategoryStaticParam,
  resolveCategoryStaticParams,
} from './category-static-params';
import {
  type CategoryPageMetadataProps,
  resolveCategoryPageMetadata,
} from './resolve-category-page-metadata';

interface PageProps extends CategoryPageMetadataProps {
  /** Demote when a parent route already committed the page H1. */
  titleHeading?: 'h1' | 'h2';
}

export function generateStaticParams(): Promise<CategoryStaticParam[]> {
  return resolveCategoryStaticParams();
}

export function generateMetadata(props: PageProps): Promise<Metadata> {
  return resolveCategoryPageMetadata(props);
}

async function CategoryListingRuntime(props: PageProps) {
  const { slug, category } = await props.params;
  if (
    !evaluateStorefrontSlugSafety(slug).safe ||
    !evaluateStorefrontSlugSafety(category).safe
  ) {
    notFound();
  }
  return (
    <StorefrontRouteAppearance identifier={slug}>
      <CategoryPageContent {...props} emitStaticQuerySeoTags />
    </StorefrontRouteAppearance>
  );
}

export default function CategoryPageRoute(props: PageProps) {
  return (
    <div data-category-page-shell="">
      <CategoryLeadImagePreload params={props.params} />
      <CategoryCommittedHeaderHero
        params={props.params}
        titleHeading={props.titleHeading}
      />
      <Suspense fallback={null}>
        <CategoryListingFilteredMarker
          params={props.params}
          searchParams={props.searchParams}
        />
      </Suspense>
      <Suspense fallback={<CategoryListingStreamFallback />}>
        <CategoryListingRuntime {...props} />
      </Suspense>
    </div>
  );
}
