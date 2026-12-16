import type { JsonLdGraphData } from '@/lib/json-ld-types';
import { BUSINESS_FAQ_ITEMS } from './business-faq-items';

const SCHEMA_CONTEXT = 'https://schema.org';

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function buildBusinessPageSchema(input: {
  merchantName: string;
  isOgabassey: boolean;
  storeBaseUrl: string;
  businessUrl: string;
  country?: string | null;
}): JsonLdGraphData {
  const baseUrl = trimTrailingSlash(input.storeBaseUrl);
  const businessUrl = trimTrailingSlash(input.businessUrl);
  const countryCode = input.country?.trim() || 'NG';
  const areaServed =
    input.isOgabassey && countryCode.toUpperCase() === 'NG'
      ? [
          { '@type': 'City', name: 'Lagos' },
          { '@type': 'Country', name: countryCode },
        ]
      : { '@type': 'Country', name: countryCode };
  const provider = {
    '@type': 'Organization',
    '@id': `${baseUrl}/#online-store`,
    name: input.merchantName,
    url: baseUrl,
  };

  return {
    '@context': SCHEMA_CONTEXT,
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${businessUrl}#breadcrumb`,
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
            name: 'For Business',
            item: businessUrl,
          },
        ],
      },
      {
        '@type': 'Service',
        '@id': `${businessUrl}#corporate-buyback`,
        name: `${input.merchantName} Corporate Device Buyback & Trade-In`,
        serviceType: 'Corporate IT Device Buyback and Trade-In',
        description:
          'Sell or trade in retired company smartphones, laptops, and tablets for bank transfer settlement or upgrade credit after physical inspection and ownership verification.',
        url: businessUrl,
        provider,
        areaServed,
      },
      {
        '@type': 'Service',
        '@id': `${businessUrl}#fleet-repair`,
        name: input.isOgabassey
          ? 'Ogabassey Repair Service — Business Fleet Maintenance'
          : `${input.merchantName} Business Fleet Repair`,
        serviceType: 'Commercial Electronics and Laptop Fleet Repair',
        description:
          'Diagnostics, screen and battery replacements, and component repairs for business laptop and phone fleets with upfront quote approval before paid work begins.',
        url: businessUrl,
        provider,
        areaServed,
      },
      {
        '@type': 'FAQPage',
        '@id': `${businessUrl}#faq`,
        mainEntity: BUSINESS_FAQ_ITEMS.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.answer,
          },
        })),
      },
    ],
  };
}
