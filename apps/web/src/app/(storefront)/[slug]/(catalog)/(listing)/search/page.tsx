import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { buildRequestScopedStoreUrl } from '@/lib/store-url';
import { resolveStorefrontSeoTitleSeparator } from '@/lib/storefront-brand-settings';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';
import { parseStorefrontSearchQueryParam } from '@/lib/storefront-search-params';
import { getStorefrontOpenGraphImages } from '@/lib/storefront-social-images';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import { isValidMerchantIdentifier } from '@/lib/validation';
import { SearchPageContent, type SearchPageProps } from './search-page-content';

export async function generateMetadata({
  params,
  searchParams,
}: SearchPageProps): Promise<Metadata> {
  const { slug } = await params;

  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

  const merchant = await getRequestScopedMerchant(slug);

  if (!merchant) {
    notFound();
  }

  const { q } = await searchParams;
  const sanitizedQuery = parseStorefrontSearchQueryParam(q);
  const baseUrl = buildRequestScopedStoreUrl(merchant, await headers());
  const canonicalUrl = sanitizedQuery
    ? `${baseUrl}/search?q=${encodeURIComponent(sanitizedQuery)}`
    : `${baseUrl}/search`;

  const merchantName = merchant.business_name?.trim() || 'our store';
  const isElectronicsMerchant = merchant.business_type
    ? merchant.business_type === 'electronics'
    : merchant.slug === 'ogabassey';
  const defaultTitle = isElectronicsMerchant
    ? 'Search Gadgets & Prices'
    : 'Search Products & Prices';
  const description = sanitizedQuery
    ? `Search results for "${sanitizedQuery}" at ${merchantName}. Compare matching options, current prices, and stock availability.`
    : isElectronicsMerchant
      ? `Search smartphones, laptops, gaming consoles, accessories, and current prices at ${merchantName}. Filter by brand, condition, and budget.`
      : `Search products and current prices at ${merchantName}. Browse available items, compare options, and check current stock.`;

  const { metadataTitle, title } = buildStorefrontMetadataTitle({
    title: sanitizedQuery ? `Search: ${sanitizedQuery}` : defaultTitle,
    separator: resolveStorefrontSeoTitleSeparator(merchant),
    suffix: merchant.business_name,
    fallback: defaultTitle,
  });
  const socialMedia = merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;

  return {
    title: metadataTitle,
    description,
    robots: {
      index: false,
      follow: true,
    },
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      type: 'website',
      siteName: merchant.business_name,
      images: getStorefrontOpenGraphImages(baseUrl, title, merchant.logo_url),
    },
    twitter: buildStorefrontTwitterMetadata({
      baseUrl,
      businessName: merchant.business_name,
      description,
      images: [merchant.logo_url],
      socialMedia,
      title,
    }),
  };
}

export default function SearchPage(props: SearchPageProps) {
  return <SearchPageContent {...props} />;
}
