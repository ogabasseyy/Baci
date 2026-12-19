import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { getOgabasseyStaticParams } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import {
  getCachedCategoryPageData,
  getRequestScopedMerchant,
  getStorefrontCategories,
} from '@/lib/cached-data';
import { asRoute } from '@/lib/routes';
import {
  generateMetaDescription,
  getIndexableRobotsMetadata,
} from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import {
  getStorefrontOpenGraphImages,
  getStorefrontTwitterImages,
} from '@/lib/storefront-social-images';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';
import CategoryPageRoute, {
  generateMetadata as generateCategoryMetadata,
} from '../[category]/page';
import { CompareHubIntro } from './compare-hub-intro';
import { CompareHubIntroDescription } from './compare-hub-intro-description';
import { buildCompareIndexSections } from './compare-index-discovery';
import { CompareIndexFallback } from './compare-index-fallback';
import { ComparePageContent } from './compare-page-content';
import {
  buildCompareCategoryPageProps,
  buildCompareNotFoundMetadata,
  type CompareIndexPageProps,
  hasActiveCompareCategory,
  hasCompareHubSearchParams,
} from './compare-page-helpers';
import { CompareRouteStyles } from './compare-route-styles';

export function generateStaticParams(): Array<{ slug: string }> {
  return getOgabasseyStaticParams();
}

export async function generateMetadata({
  params,
  searchParams,
}: CompareIndexPageProps): Promise<Metadata> {
  const { slug } = await params;

  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

  const merchant = await getRequestScopedMerchant(slug);

  if (!merchant) {
    return buildCompareNotFoundMetadata();
  }

  const storeUrl = buildStoreUrl(merchant);
  const { categories, queryFailed } = await getStorefrontCategories(
    merchant.id
  );

  if (!queryFailed && hasActiveCompareCategory(categories)) {
    return generateCategoryMetadata(
      buildCompareCategoryPageProps(slug, searchParams)
    );
  }

  const sections = await buildCompareIndexSections({
    categories,
    getCategoryPageData: (categorySlug, productOffset, productLimit) =>
      getCachedCategoryPageData(
        merchant.id,
        categorySlug,
        merchant.slug,
        productOffset,
        productLimit
      ),
    linksPerCategoryLimit: 1,
    storeUrl,
    totalLinkLimit: 1,
  });
  const hasCompareSections = sections.length > 0;
  const hasQueryParams = await hasCompareHubSearchParams(searchParams);
  const { metadataTitle: title, title: compareTitle } =
    buildStorefrontMetadataTitle({
      title: `Compare products | ${merchant.business_name}`,
      fallback: 'Compare products',
    });
  const description = generateMetaDescription(
    `Compare ${merchant.business_name} products by category, specs, pricing, condition, warranty, and buying fit.`,
    160,
    {
      minLength: 110,
      fallback: `Compare products from ${merchant.business_name} by specs, price, category, and buying priorities before checkout.`,
    }
  );

  return {
    title,
    description,
    alternates: {
      canonical: `${storeUrl}/compare`,
    },
    robots:
      !queryFailed && hasCompareSections && !hasQueryParams
        ? getIndexableRobotsMetadata()
        : { index: false, follow: true },
    openGraph: {
      title: compareTitle,
      description,
      url: `${storeUrl}/compare`,
      type: 'website',
      siteName: merchant.business_name,
      images: getStorefrontOpenGraphImages(
        storeUrl,
        compareTitle,
        merchant.logo_url
      ),
    },
    twitter: {
      card: 'summary_large_image',
      title: compareTitle,
      description,
      images: getStorefrontTwitterImages(storeUrl, merchant.logo_url),
    },
  };
}

export async function CompareIndexRuntime(props: CompareIndexPageProps) {
  const { slug } = await props.params;

  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

  const merchant = await getRequestScopedMerchant(slug);

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  if (merchant) {
    const { categories, queryFailed } = await getStorefrontCategories(
      merchant.id
    );

    if (!queryFailed && hasActiveCompareCategory(categories)) {
      return (
        <div data-compare-category-page="">
          <CategoryPageRoute
            {...buildCompareCategoryPageProps(slug, props.searchParams)}
          />
        </div>
      );
    }
  }

  return (
    <div className="compare-route pb-20">
      <div className="compare-wrap">
        {merchant?.slug === 'ogabassey' && (
          <Link
            className="mb-5 inline-flex min-h-12 items-center rounded-full bg-store-primary px-5 font-semibold text-store-primary-text"
            href={asRoute(
              `${isDomainIdentifier(slug) ? '' : '/ogabassey'}/phone-finder?compare=pick`
            )}
            prefetch={false}
          >
            Choose two phones
          </Link>
        )}
        <ComparePageContent omitIntro {...props} />
      </div>
    </div>
  );
}

const COMPARE_HUB_SHELL_CLASS = 'compare-route pb-4 pt-6';

async function CompareHubResolvedIntro({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (!isValidMerchantIdentifier(slug)) {
    return null;
  }

  const merchant = await getRequestScopedMerchant(slug);
  if (isStorefrontUnpublished(merchant)) {
    return null;
  }
  const merchantName = merchant?.business_name?.trim();
  if (!merchantName) {
    return null;
  }

  return <CompareHubIntroDescription merchantName={merchantName} />;
}

export default function CompareIndexPage(props: CompareIndexPageProps) {
  return (
    <main className={COMPARE_HUB_SHELL_CLASS}>
      <CompareRouteStyles />
      <header data-compare-hub-chrome="">
        <div className="compare-wrap">
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-2 text-sm text-store-background-text/55"
          >
            <Link
              className="transition-colors hover:text-store-primary"
              href={asRoute('.')}
              prefetch={false}
            >
              Home
            </Link>{' '}
            <span aria-hidden="true">/</span>{' '}
            <span className="font-medium text-store-background-text">
              Compare products
            </span>
          </nav>
          <CompareHubIntro
            description={
              <Suspense fallback={null}>
                <CompareHubResolvedIntro params={props.params} />
              </Suspense>
            }
          />
        </div>
      </header>
      <Suspense
        fallback={
          <div className="compare-route pb-20">
            <div className="compare-wrap">
              <CompareIndexFallback hideChrome />
            </div>
          </div>
        }
      >
        <CompareIndexRuntime {...props} />
      </Suspense>
    </main>
  );
}
