import type { JsonLdGraphData } from '@/lib/json-ld-types';
import { buildFaqPageNode } from './build-faq-page-node';
import { buildStorefrontOrganizationProvider } from './build-storefront-organization-provider';
import { buildStorefrontServiceArea } from './build-storefront-service-area';
import { IMEI_CHECK_FAQ_ITEMS } from './imei-check-faq-items';
import { STOREFRONT_SCHEMA_CONTEXT } from './storefront-schema-context';
import { trimTrailingSlash } from './trim-trailing-slash';

export function buildImeiCheckPageSchema(input: {
  merchantName: string;
  isOgabassey: boolean;
  storeBaseUrl: string;
  imeiCheckUrl: string;
  country?: string | null;
}): JsonLdGraphData {
  const baseUrl = trimTrailingSlash(input.storeBaseUrl);
  const imeiCheckUrl = trimTrailingSlash(input.imeiCheckUrl);
  const areaServed = buildStorefrontServiceArea(
    input.isOgabassey,
    input.country
  );
  const provider = buildStorefrontOrganizationProvider(
    input.merchantName,
    baseUrl
  );

  return {
    '@context': STOREFRONT_SCHEMA_CONTEXT,
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${imeiCheckUrl}#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: input.merchantName,
            item: baseUrl,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Phone IMEI Check',
            item: imeiCheckUrl,
          },
        ],
      },
      {
        '@type': 'WebApplication',
        '@id': `${imeiCheckUrl}#imei-checker`,
        name: `${input.merchantName} Phone IMEI Check & Verification`,
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: 'Any',
        url: imeiCheckUrl,
        description:
          'Verify phone IMEI identity, blacklist indicators, carrier locks, and model status before buying, swapping, repairing, or reselling a phone.',
        provider,
      },
      {
        '@type': 'Service',
        '@id': `${imeiCheckUrl}#imei-verification-service`,
        name: `${input.merchantName} Phone IMEI Verification`,
        serviceType: 'Device IMEI Identity and Blacklist Verification',
        url: imeiCheckUrl,
        provider,
        areaServed,
      },
      buildFaqPageNode(`${imeiCheckUrl}#faq`, IMEI_CHECK_FAQ_ITEMS),
    ],
  };
}
