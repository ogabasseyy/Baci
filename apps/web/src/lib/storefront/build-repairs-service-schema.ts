import type { JsonLdGraphData, JsonLdGraphNode } from '@/lib/json-ld-types';
import { REPAIRS_TRUST_FAQ_ITEMS } from './repairs-trust-faq';

const SCHEMA_CONTEXT = 'https://schema.org';

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function buildRepairsServiceSchema(input: {
  merchantName: string;
  isOgabassey: boolean;
  includeFaq: boolean;
  storeBaseUrl: string;
  repairsUrl: string;
  country?: string | null;
}): JsonLdGraphData {
  const baseUrl = trimTrailingSlash(input.storeBaseUrl);
  const repairsUrl = trimTrailingSlash(input.repairsUrl);
  const countryCode = input.country?.trim() || 'NG';
  const areaServed =
    input.isOgabassey && countryCode.toUpperCase() === 'NG'
      ? [
          { '@type': 'City', name: 'Lagos' },
          { '@type': 'Country', name: countryCode },
        ]
      : { '@type': 'Country', name: countryCode };

  const graph: JsonLdGraphNode[] = [
    {
      '@type': 'Service',
      '@id': `${repairsUrl}#repair-service`,
      name: input.isOgabassey
        ? 'Ogabassey Repair Service'
        : `${input.merchantName} Device Repair Service`,
      serviceType: 'Consumer Electronics Repair',
      description:
        'Diagnostics, screen and battery replacements, and component repairs for smartphones, laptops, tablets, and gaming consoles with upfront quotes before work begins.',
      url: repairsUrl,
      provider: {
        '@type': 'Organization',
        '@id': `${baseUrl}/#online-store`,
        name: input.merchantName,
        url: baseUrl,
      },
      areaServed,
    },
  ];

  if (input.includeFaq) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${repairsUrl}#faq`,
      mainEntity: REPAIRS_TRUST_FAQ_ITEMS.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.answer,
        },
      })),
    });
  }

  return {
    '@context': SCHEMA_CONTEXT,
    '@graph': graph,
  };
}
