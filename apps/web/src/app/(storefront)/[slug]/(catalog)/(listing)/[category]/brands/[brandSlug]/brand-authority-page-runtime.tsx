import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { cache } from 'react';
import { brandAuthorityPageLoader } from '@/lib/storefront-category/load-brand-authority-page';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { isDomainIdentifier } from '@/lib/validation';
import { BrandAuthorityPageContent } from './brand-authority-page-content';

interface BrandAuthorityPageRouteProps {
  params: Promise<{
    slug: string;
    category: string;
    brandSlug: string;
  }>;
}

const loadIndexableBrandAuthorityPageData = cache(
  async (merchantSlug: string, categorySlug: string, brandSlug: string) => {
    const page = await brandAuthorityPageLoader.load(
      {
        merchantSlug,
        categorySlug,
        brandSlug,
      },
      { includeRequestPathPrefix: false }
    );

    if (!page) {
      notFound();
    }

    return { page, merchantSlug };
  }
);

async function loadIndexableBrandAuthorityPage(
  props: BrandAuthorityPageRouteProps
) {
  const resolvedParams = await props.params;
  const { page, merchantSlug } = await loadIndexableBrandAuthorityPageData(
    resolvedParams.slug,
    resolvedParams.category,
    resolvedParams.brandSlug
  );

  return { page, resolvedParams, merchantSlug };
}

async function renderBrandAuthorityPage(props: BrandAuthorityPageRouteProps) {
  const { page, merchantSlug } = await loadIndexableBrandAuthorityPage(props);
  if (isStorefrontUnpublished(page.merchant)) {
    return null;
  }
  if (isDomainIdentifier(merchantSlug)) {
    return <BrandAuthorityPageContent page={{ ...page, pathPrefix: '' }} />;
  }
  await connection();
  const pathPrefix = await brandAuthorityPageLoader.getStorefrontPathPrefix(
    merchantSlug,
    page.merchant.slug
  );

  return <BrandAuthorityPageContent page={{ ...page, pathPrefix }} />;
}

export const brandAuthorityPageRuntime = {
  loadIndexablePage: loadIndexableBrandAuthorityPage,
  render: renderBrandAuthorityPage,
};
