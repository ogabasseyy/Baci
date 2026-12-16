import type { RepairDeviceBrandGroup } from '@baci/shared/repairs';
import { headers } from 'next/headers';
import { JsonLd } from '@/components/seo/json-ld';
import { OgabasseyV2Repairs } from '@/components/storefront/ogabassey/pages/repairs';
import { GenericRepairsPage } from '@/components/storefront/repairs/GenericRepairsPage';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import type { CachedMerchant } from '@/lib/cached-data';
import { isRepairsCatalogEnabled } from '@/lib/repairs/repairs-feature';
import type { StoreRepairProduct } from '@/lib/repairs/store-repair-products';
import { generateBreadcrumbSchema } from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { buildRepairsServiceSchema } from '@/lib/storefront/build-repairs-service-schema';
import { buildRepairsIndexSchema } from '@/lib/storefront-repairs/repairs-schema';
import { UtilitySponsoredBreak } from '../UtilitySponsoredBreak';

export interface RepairsPageRouteProps {
  params: Promise<{ slug: string }>;
}

export interface RepairsPageContentProps extends RepairsPageRouteProps {
  groups?: RepairDeviceBrandGroup[];
  storeDevices?: StoreRepairProduct[];
  merchant: CachedMerchant;
  omitHero?: boolean;
}

function isOgabasseyMerchant(merchant: CachedMerchant): boolean {
  return merchant.template_id === OGABASSEY_TEMPLATE_ID;
}

export function isCatalogEnabledForMerchant(merchant: CachedMerchant): boolean {
  return isRepairsCatalogEnabled({
    businessType: merchant.business_type,
    repairsCatalogEnabled: merchant.feature_settings?.repairs_catalog_enabled,
  });
}

export function shouldRenderRepairsPage(merchant: CachedMerchant): boolean {
  return isOgabasseyMerchant(merchant) || isCatalogEnabledForMerchant(merchant);
}

function getRepairsBasePath(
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

export async function RepairsPageContent({
  groups,
  storeDevices,
  merchant,
  omitHero = false,
}: RepairsPageContentProps) {
  const baseUrl = buildStoreUrl(merchant);
  const canonicalUrl = `${baseUrl}/repairs`;
  const breadcrumbSchema = generateBreadcrumbSchema([
    { name: merchant.business_name || 'Home', url: baseUrl },
    { name: 'Repairs', url: canonicalUrl },
  ]);
  const basePath = getRepairsBasePath(await headers(), merchant);
  const repairsIndexSchema = groups?.length
    ? buildRepairsIndexSchema({
        groups,
        merchantName: merchant.business_name,
        repairsUrl: canonicalUrl,
        storeBaseUrl: baseUrl,
      })
    : null;
  const isOgabasseyTemplate = isOgabasseyMerchant(merchant);
  const repairsServiceSchema = buildRepairsServiceSchema({
    merchantName: merchant.business_name || 'Ogabassey',
    isOgabassey: merchant.slug?.toLowerCase() === 'ogabassey',
    includeFaq: isOgabasseyTemplate,
    storeBaseUrl: baseUrl,
    repairsUrl: canonicalUrl,
    country: merchant.country,
  });

  return (
    <>
      <JsonLd data={breadcrumbSchema} />
      <JsonLd data={repairsServiceSchema} />
      {repairsIndexSchema && <JsonLd data={repairsIndexSchema} />}
      {isOgabasseyTemplate ? (
        <>
          <OgabasseyV2Repairs
            basePath={basePath}
            groups={groups}
            merchantName={merchant.business_name}
            storeDevices={storeDevices}
            omitHero={omitHero}
          />
          <UtilitySponsoredBreak
            className="mx-auto max-w-[1400px] bg-store-secondary px-4 pb-12 md:px-6"
            merchantSlug={merchant.slug}
            placementKey="PRODUCT_GRID_MPU"
            slotInstance="repairs-break"
          />
        </>
      ) : (
        <GenericRepairsPage
          basePath={basePath}
          groups={groups ?? []}
          merchantName={merchant.business_name}
        />
      )}
    </>
  );
}
