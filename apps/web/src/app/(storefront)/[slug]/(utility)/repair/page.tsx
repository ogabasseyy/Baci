import type { Metadata } from 'next';
import { Suspense } from 'react';
import { repairsPageStyles } from '@/components/storefront/ogabassey/pages/repairs-page-styles';
import type { RepairBookingPreselection } from '@/components/storefront/RepairBookingWizard';
import {
  type CachedMerchant,
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { getRepairDeviceDetailBySlug } from '@/lib/repairs/repairs-catalog-data';
import { isRepairsCatalogEnabled } from '@/lib/repairs/repairs-feature';
import { getStoreRepairProduct } from '@/lib/repairs/store-repair-products';
import { buildStoreUrl } from '@/lib/store-url';
import { resolveStorefrontSeoTitleSeparator } from '@/lib/storefront-brand-settings';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { getStorefrontOpenGraphImages } from '@/lib/storefront-social-images';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';
import { repairBookingSearchParamsSchema } from '@/schemas/repair-actions';
import { getOgabasseyStaticParams } from '../../ogabassey-static-params';
import { RepairBookingFallback } from './repair-booking-fallback';
import { RepairBookingLcpIntro } from './repair-booking-lcp-intro';
import type { RepairPageRouteProps } from './repair-page-content';

export function generateStaticParams(): Array<{ slug: string }> {
  return getOgabasseyStaticParams();
}

export async function getRepairMerchant(slug: string) {
  if (!isValidMerchantIdentifier(slug)) {
    return null;
  }

  const lookupKey = slug.toLowerCase();
  return isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(lookupKey)
    : await getCachedMerchant(lookupKey);
}

async function resolveBookingPreselection(
  merchant: CachedMerchant,
  searchParams: { device?: string; quote?: string; product?: string }
): Promise<RepairBookingPreselection | undefined> {
  const parsedProduct = repairBookingSearchParamsSchema.safeParse(searchParams);
  if (
    parsedProduct.success &&
    parsedProduct.data.product &&
    !parsedProduct.data.device
  ) {
    const product = await getStoreRepairProduct(
      merchant.id,
      parsedProduct.data.product
    );
    return product
      ? { deviceLabel: product.displayName, deviceType: product.deviceType }
      : undefined;
  }
  if (
    !isRepairsCatalogEnabled({
      businessType: merchant.business_type,
      repairsCatalogEnabled: merchant.feature_settings?.repairs_catalog_enabled,
    })
  ) {
    return undefined;
  }

  const parsedParams = repairBookingSearchParamsSchema.safeParse(searchParams);
  if (!parsedParams.success || !parsedParams.data.device) {
    return undefined;
  }

  const detail = await getRepairDeviceDetailBySlug(
    merchant.id,
    parsedParams.data.device
  );
  if (!detail) {
    return undefined;
  }

  const matchedQuote = parsedParams.data.quote
    ? detail.quotes.find((quote) => quote.id === parsedParams.data.quote)
    : undefined;

  return {
    deviceId: detail.device.id,
    deviceLabel: `${detail.device.brand} ${detail.device.model}`.trim(),
    deviceSlug: detail.device.slug,
    deviceType: detail.device.deviceType,
    isFromPrice: matchedQuote?.isFromPrice,
    quoteId: matchedQuote?.id,
    quoteLabel: matchedQuote?.serviceTypeName,
    quotePrice: matchedQuote?.price,
  };
}

export async function generateMetadata({
  params,
}: RepairPageRouteProps): Promise<Metadata> {
  const { slug } = await params;
  const merchant = await getRepairMerchant(slug);
  const { canUseRepairBooking } = await import('./repair-page-content');

  if (!canUseRepairBooking(merchant)) {
    return {
      title: 'Store Not Found',
    };
  }

  const baseUrl = buildStoreUrl(merchant);
  const canonicalUrl = `${baseUrl}/repair`;
  const { metadataTitle, title } = buildStorefrontMetadataTitle({
    title: 'Book a Device Repair',
    separator: resolveStorefrontSeoTitleSeparator(merchant),
    suffix: merchant.business_name,
    fallback: 'Book a Device Repair',
  });
  const description = `Book phone, laptop, console and gadget repairs with ${merchant.business_name}. Submit fault details, choose drop-off or pickup, and track your repair booking.`;
  const socialMedia = merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;

  return {
    title: metadataTitle,
    description,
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

export async function RepairPageResolved(props: RepairPageRouteProps) {
  const { slug } = await props.params;
  const merchant = await getRepairMerchant(slug);
  if (isStorefrontUnpublished(merchant)) {
    return null;
  }
  const { canUseRepairBooking, RepairPageContent } = await import(
    './repair-page-content'
  );
  const preselection = canUseRepairBooking(merchant)
    ? await resolveBookingPreselection(
        merchant,
        await props.searchParams
      ).catch(() => {
        console.warn('Storefront repair booking preselection unavailable');
        return undefined;
      })
    : undefined;

  return RepairPageContent({
    merchant,
    omitIntro: true,
    params: props.params,
    preselection,
    searchParams: props.searchParams,
  });
}

export default function RepairPage(props: RepairPageRouteProps) {
  return (
    <div className="ogabassey-repairs-surface px-4 pt-6 pb-10 sm:px-6 sm:pt-8">
      <style href="ogabassey-repairs-design" precedence="default">
        {repairsPageStyles}
      </style>
      <div className="mx-auto max-w-5xl">
        <RepairBookingLcpIntro />
        <Suspense fallback={<RepairBookingFallback hideIntro />}>
          <RepairPageResolved {...props} />
        </Suspense>
      </div>
    </div>
  );
}
