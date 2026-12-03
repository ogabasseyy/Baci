import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { getRepairDevicesForMerchant } from '@/lib/repairs/repairs-catalog-data';
import { getStoreRepairProducts } from '@/lib/repairs/store-repair-products';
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
import {
  getOgabasseyStaticParams,
  isOgabasseyStaticTenant,
} from '../../ogabassey-static-params';
import { RepairsLabCommittedHero } from './repairs-lab-committed-hero';
import { RepairsLabFallback } from './repairs-lab-fallback';
import {
  isCatalogEnabledForMerchant,
  RepairsPageContent,
  type RepairsPageRouteProps,
  shouldRenderRepairsPage,
} from './repairs-page-content';

export function generateStaticParams(): Array<{ slug: string }> {
  return getOgabasseyStaticParams();
}

export async function getRepairsMerchant(slug: string) {
  if (!isValidMerchantIdentifier(slug)) {
    return null;
  }

  const lookupKey = slug.toLowerCase();
  return isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(lookupKey)
    : await getCachedMerchant(lookupKey);
}

export async function generateMetadata({
  params,
}: RepairsPageRouteProps): Promise<Metadata> {
  const { slug } = await params;
  const merchant = await getRepairsMerchant(slug);

  if (!merchant || !shouldRenderRepairsPage(merchant)) {
    return {
      title: 'Repair Service Not Found',
    };
  }

  const baseUrl = buildStoreUrl(merchant);
  const canonicalUrl = `${baseUrl}/repairs`;
  const { metadataTitle, title } = buildStorefrontMetadataTitle({
    title: `Device Repairs - ${merchant.business_name}`,
    fallback: 'Device Repairs',
  });
  const description = `Explore phone, laptop, and gadget repair services from ${merchant.business_name} with available service quotes and device assessment before repair approval.`;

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
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: getStorefrontTwitterImages(baseUrl, merchant.logo_url),
    },
  };
}

async function RepairsPageResolved(props: RepairsPageRouteProps) {
  const { slug } = await props.params;
  const merchant = await getRepairsMerchant(slug);

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  if (!merchant || !shouldRenderRepairsPage(merchant)) {
    notFound();
  }

  // This catalog is uncached. Keep its read out of prerendering while the
  // committed hero remains in the static shell above this Suspense boundary.
  await connection();

  const groups = isCatalogEnabledForMerchant(merchant)
    ? await getRepairDevicesForMerchant(merchant.id).catch((error) => {
        console.error('Error loading repair devices for storefront:', error);
        return [];
      })
    : undefined;

  const storeDevices =
    merchant.template_id === OGABASSEY_TEMPLATE_ID &&
    groups &&
    groups.length === 0
      ? await getStoreRepairProducts(merchant.id).catch(() => {
          console.warn('Storefront repair product catalogue unavailable');
          return [];
        })
      : undefined;

  return (
    <RepairsPageContent
      storeDevices={storeDevices}
      groups={groups}
      merchant={merchant}
      omitHero={isOgabasseyStaticTenant(slug)}
      {...props}
    />
  );
}

export default function RepairsPage(props: RepairsPageRouteProps) {
  return (
    <>
      <RepairsLabCommittedHero params={props.params} />
      <Suspense fallback={<RepairsLabFallback hideHero />}>
        <RepairsPageResolved {...props} />
      </Suspense>
    </>
  );
}
