import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CatalogListingLoading } from '@/app/(storefront)/[slug]/storefront-loading-ui';
import { CategoryPageContent } from './category-page-content';
import {
  type CategoryPageMetadataProps,
  resolveCategoryPageMetadata,
} from './resolve-category-page-metadata';

interface PageProps extends CategoryPageMetadataProps {
  /** Demote when a parent route already committed the page H1. */
  titleHeading?: 'h1' | 'h2';
}

export function generateMetadata(props: PageProps): Promise<Metadata> {
  return resolveCategoryPageMetadata(props);
}

function CategoryListingRuntime(props: PageProps) {
  return <CategoryPageContent {...props} emitStaticQuerySeoTags />;
}

export default function CategoryPageRoute(props: PageProps) {
  return (
    <Suspense fallback={<CatalogListingLoading />}>
      <CategoryListingRuntime {...props} />
    </Suspense>
  );
}
