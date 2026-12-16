import type { JsonLdGraphData } from '@/lib/json-ld-types';
import { SWAP_FAQ_ITEMS } from './swap-faq-items';

const SCHEMA_CONTEXT = 'https://schema.org';

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function buildSwapPageSchema(input: {
  merchantName: string;
  isOgabassey: boolean;
  storeBaseUrl: string;
  swapUrl: string;
  country?: string | null;
}): JsonLdGraphData {
  const baseUrl = trimTrailingSlash(input.storeBaseUrl);
  const swapUrl = trimTrailingSlash(input.swapUrl);
  const countryCode = input.country?.trim() || 'NG';
  const areaServed =
    input.isOgabassey && countryCode.toUpperCase() === 'NG'
      ? [
          { '@type': 'City', name: 'Lagos' },
          { '@type': 'Country', name: countryCode },
        ]
      : { '@type': 'Country', name: countryCode };

  return {
    '@context': SCHEMA_CONTEXT,
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${swapUrl}#breadcrumb`,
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
            name: 'Swap & Trade-In',
            item: swapUrl,
          },
        ],
      },
      {
        '@type': 'Service',
        '@id': `${swapUrl}#swap-service`,
        name: `${input.merchantName} Swap & Trade-In`,
        serviceType: 'Device Trade-In and Upgrade Valuation',
        description:
          'Trade in an eligible phone, laptop, console, or tablet, keep working electronics in circulation, and put confirmed device value toward your next upgrade.',
        url: swapUrl,
        provider: {
          '@type': 'Organization',
          '@id': `${baseUrl}/#online-store`,
          name: input.merchantName,
          url: baseUrl,
        },
        areaServed,
      },
      {
        '@type': 'FAQPage',
        '@id': `${swapUrl}#faq`,
        mainEntity: SWAP_FAQ_ITEMS.map((item) => ({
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
