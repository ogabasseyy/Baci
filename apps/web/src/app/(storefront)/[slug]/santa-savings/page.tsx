import { santaEmailAttribution } from '@baci/shared/lib/santa-email-attribution';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { Suspense } from 'react';
import { OgabasseySantaSavingsDetails } from '@/app/(storefront)/ogabassey/ogabassey-santa-savings-details';
import {
  OGABASSEY_BRAND_NAME,
  OGABASSEY_MERCHANT_ID,
  OGABASSEY_SANTA_SOCIAL_IMAGE_URL,
  OGABASSEY_SOCIAL_IMAGE_FORMAT,
  OGABASSEY_TWITTER_HANDLE,
} from '@/config/ogabassey';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { buildRequestScopedStoreUrl } from '@/lib/store-url';
import { resolveMerchantContextIdentifier } from '@/lib/storefront-route-identifier';
import { isDomainIdentifier } from '@/lib/validation';
import CategoryPage, {
  generateMetadata as generateCategoryMetadata,
} from '../(catalog)/(listing)/[category]/page';
import { SantaLetterLink } from './santa-letter-link';

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function asCategoryProps(props: PageProps) {
  return {
    ...props,
    params: props.params.then(({ slug }) => ({
      slug,
      category: 'santa-savings',
    })),
  };
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const { slug } = await props.params;
  const merchant = await getRequestScopedMerchant(slug);
  if (!merchant?.is_published || merchant.id !== OGABASSEY_MERCHANT_ID) {
    return generateCategoryMetadata(asCategoryProps(props));
  }

  const isLetter = (await props.searchParams).intent === 'letter';
  const canonical = `${buildRequestScopedStoreUrl(merchant, await headers())}/santa-savings${isLetter ? '?intent=letter' : ''}`;
  const title = isLetter
    ? 'Write my letter to Santa | Ogabassey'
    : 'Santa Savings Challenge | Ogabassey';
  const description = isLetter
    ? 'Open your letter in the Ogabassey app. Saving is optional.'
    : 'Pick a device, set your savings target and write to Santa in the Ogabassey app. Join the challenge from 7–25 December 2026.';
  const image = {
    url: OGABASSEY_SANTA_SOCIAL_IMAGE_URL,
    alt: isLetter
      ? 'Write to Santa in the Ogabassey app'
      : 'Santa Savings Challenge, 7–25 December 2026, in the Ogabassey app',
  };
  return {
    title: { absolute: title },
    description,
    alternates: { canonical },
    openGraph: {
      type: 'website',
      siteName: OGABASSEY_BRAND_NAME,
      url: canonical,
      title,
      description,
      images: [{ ...image, ...OGABASSEY_SOCIAL_IMAGE_FORMAT }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      site: OGABASSEY_TWITTER_HANDLE,
      creator: OGABASSEY_TWITTER_HANDLE,
      images: [image],
    },
  };
}

async function SantaSavingsRuntime(props: PageProps) {
  const { slug } = await props.params;
  const merchant = await getRequestScopedMerchant(slug);
  if (!merchant?.is_published || merchant.id !== OGABASSEY_MERCHANT_ID) {
    return <CategoryPage {...asCategoryProps(props)} />;
  }

  const context = resolveMerchantContextIdentifier(await headers());
  const pathPrefix = context || isDomainIdentifier(slug) ? '' : `/${slug}`;
  const params = await props.searchParams;
  const attribution = santaEmailAttribution(params);
  if (params.intent === 'letter') {
    return <SantaLetterLink attribution={attribution} />;
  }
  return (
    <OgabasseySantaSavingsDetails
      pathPrefix={pathPrefix}
      attribution={attribution}
    />
  );
}

export default function SantaSavingsPage(props: PageProps) {
  return (
    <Suspense fallback={null}>
      <SantaSavingsRuntime {...props} />
    </Suspense>
  );
}
