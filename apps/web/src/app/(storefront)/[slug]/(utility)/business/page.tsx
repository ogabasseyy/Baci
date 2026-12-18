import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { JsonLd } from '@/components/seo/json-ld';
import { OgabasseyBusinessPage } from '@/components/storefront/ogabassey/pages/business-page';
import { STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM } from '@/config/storefront-metadata-cache-bots';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { getIndexableRobotsMetadata } from '@/lib/seo-utils';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { buildStoreUrl } from '@/lib/store-url';
import { buildBusinessPageSchema } from '@/lib/storefront/build-business-page-schema';
import { resolveStorefrontSeoTitleSeparator } from '@/lib/storefront-brand-settings';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { getStorefrontOpenGraphImages } from '@/lib/storefront-social-images';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';
import CategoryPageRoute, {
  generateMetadata as generateCategoryMetadata,
} from '../../(catalog)/(listing)/[category]/page';
import { getOgabasseyStaticParams } from '../../ogabassey-static-params';

interface BusinessPageProps {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

function asCategoryProps(props: BusinessPageProps) {
  return {
    params: props.params.then(({ slug }) => ({
      slug,
      category: 'business',
    })),
    searchParams: props.searchParams ?? Promise.resolve({}),
  };
}

export function generateStaticParams(): { slug: string }[] {
  return getOgabasseyStaticParams();
}

async function resolveBusinessMerchant(slug: string) {
  if (!isValidMerchantIdentifier(slug)) return null;
  const lookupKey = slug.toLowerCase();
  return isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(lookupKey)
    : await getCachedMerchant(lookupKey);
}

function getBusinessBasePath(
  headersList: { get(name: string): string | null },
  merchant: { custom_domain?: string | null; slug: string }
): string {
  const requestMerchantSlug = headersList.get('x-merchant-slug')?.toLowerCase();
  const merchantSlug = merchant.slug.toLowerCase();
  const requestCustomDomain = headersList.get('x-custom-domain')?.toLowerCase();
  const merchantCustomDomain = merchant.custom_domain?.toLowerCase();
  const servedAtDomainRoot =
    requestMerchantSlug === merchantSlug ||
    (requestCustomDomain != null &&
      requestCustomDomain.length > 0 &&
      requestCustomDomain === merchantCustomDomain);

  return servedAtDomainRoot ? '' : `/${merchant.slug}`;
}

export async function generateMetadata(
  props: BusinessPageProps
): Promise<Metadata> {
  const { slug } = await props.params;
  const merchant = await resolveBusinessMerchant(slug);

  if (!merchant) {
    return { title: 'Store Not Found' };
  }

  if (merchant.template_id !== OGABASSEY_TEMPLATE_ID) {
    return generateCategoryMetadata(asCategoryProps(props));
  }

  const baseUrl = buildStoreUrl(merchant);
  const canonicalUrl = `${baseUrl}/business`;
  const { metadataTitle, title } = buildStorefrontMetadataTitle({
    title: 'Corporate Device Buyback & Fleet Repair',
    separator: resolveStorefrontSeoTitleSeparator(merchant),
    suffix: merchant.business_name,
    fallback: 'Corporate Device Buyback & Fleet Repair',
  });
  const description =
    'Sell or trade in retired company laptops, phones, and tablets or book business fleet repairs with Ogabassey Repair Service in Lagos.';
  const socialMedia = merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;

  return {
    title: metadataTitle,
    description,
    alternates: { canonical: canonicalUrl },
    robots: getIndexableRobotsMetadata(),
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

export default async function BusinessPage(props: BusinessPageProps) {
  const { slug } = await props.params;
  const query = props.searchParams ? await props.searchParams : {};
  const merchant = await resolveBusinessMerchant(slug);

  if (!merchant) {
    notFound();
  }

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  if (merchant.template_id !== OGABASSEY_TEMPLATE_ID) {
    if (
      isDomainIdentifier(slug) &&
      merchant.slug &&
      (await getCurrentSlugForAlias('business'))?.toLowerCase() ===
        merchant.slug.toLowerCase()
    ) {
      const search = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (key === STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM) continue;
        if (Array.isArray(value)) {
          for (const entry of value) search.append(key, entry);
        } else if (value !== undefined) {
          search.append(key, value);
        }
      }
      redirect(`/${search.size ? `?${search.toString()}` : ''}`);
    }
    return <CategoryPageRoute {...asCategoryProps(props)} />;
  }

  const baseUrl = buildStoreUrl(merchant);
  const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
  const basePath = getBusinessBasePath(await headers(), merchant);
  const businessSchema = buildBusinessPageSchema({
    merchantName: merchant.business_name || 'Ogabassey',
    isOgabassey: merchant.slug?.toLowerCase() === 'ogabassey',
    storeBaseUrl: baseUrl,
    businessUrl: `${baseUrl}/business`,
    country: merchant.country,
  });

  return (
    <>
      <JsonLd data={businessSchema} />
      <OgabasseyBusinessPage
        basePath={basePath}
        businessAddress={
          trustProfile.businessAddress || merchant.business_address || undefined
        }
        merchantName={merchant.business_name || 'Ogabassey'}
        supportEmail={
          trustProfile.supportEmail ||
          merchant.support_email?.trim() ||
          undefined
        }
        supportPhone={
          trustProfile.supportPhone ||
          merchant.support_phone?.trim() ||
          undefined
        }
        whatsappNumber={trustProfile.whatsappNumber}
      />
    </>
  );
}
