import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CatalogListingLoading } from '@/app/(storefront)/[slug]/storefront-loading-ui';
import { getIndexableRobotsMetadata } from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import {
  getStorefrontOpenGraphImages,
  getStorefrontTwitterImages,
} from '@/lib/storefront-social-images';
import { isDomainIdentifier } from '@/lib/validation';
import { ModelFamilyLeadImagePreload } from './model-family-lead-image-preload';
import {
  type ModelFamilyPageRouteProps,
  modelFamilyPageRuntime,
} from './model-family-page-runtime';
import {
  type ModelFamilyStaticParam,
  resolveModelFamilyStaticParams,
} from './model-family-static-params';

export function generateStaticParams(): Promise<ModelFamilyStaticParam[]> {
  return resolveModelFamilyStaticParams();
}

export async function generateMetadata(
  props: ModelFamilyPageRouteProps
): Promise<Metadata> {
  const { page } = await modelFamilyPageRuntime.loadIndexablePage(props);
  let baseUrl = page.merchant ? buildStoreUrl(page.merchant) : '';
  if (!baseUrl) {
    try {
      baseUrl = new URL(page.canonicalUrl).origin;
    } catch {
      baseUrl = '';
    }
  }

  const imageCandidates = [page.products?.[0]?.image];

  return {
    title: { absolute: page.metaTitle },
    description: page.metaDescription,
    alternates: { canonical: page.canonicalUrl },
    robots: getIndexableRobotsMetadata(),
    openGraph: {
      title: page.metaTitle,
      description: page.metaDescription,
      url: page.canonicalUrl,
      type: 'website',
      siteName: page.merchant?.business_name,
      images: getStorefrontOpenGraphImages(
        baseUrl,
        page.metaTitle,
        ...imageCandidates
      ),
    },
    twitter: {
      card: 'summary_large_image',
      title: page.metaTitle,
      description: page.metaDescription,
      images: getStorefrontTwitterImages(baseUrl, ...imageCandidates),
    },
  };
}

function ModelFamilyPageRuntime(props: ModelFamilyPageRouteProps) {
  return modelFamilyPageRuntime.render(props);
}

async function ModelFamilyPageBody(props: ModelFamilyPageRouteProps) {
  const { slug } = await props.params;
  if (isDomainIdentifier(slug)) {
    return <ModelFamilyPageRuntime {...props} />;
  }

  return (
    <Suspense fallback={<CatalogListingLoading />}>
      <ModelFamilyPageRuntime {...props} />
    </Suspense>
  );
}

export default function ModelFamilyPage(props: ModelFamilyPageRouteProps) {
  return (
    <>
      <ModelFamilyLeadImagePreload params={props.params} />
      <ModelFamilyPageBody {...props} />
    </>
  );
}
