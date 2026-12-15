import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { CatalogListingLoading } from '@/app/(storefront)/[slug]/storefront-loading-ui';
import { StorefrontRouteAppearance } from '@/app/(storefront)/storefront-route-appearance';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import { CategoryLeadImagePreload } from './category-lead-image-preload';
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
    <>
      <CategoryLeadImagePreload params={props.params} />
      <Suspense fallback={<CatalogListingLoading />}>
        <CategoryListingRuntime {...props} />
      </Suspense>
    </>
  );
}
