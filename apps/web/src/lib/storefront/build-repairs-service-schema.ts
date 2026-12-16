import type { JsonLdGraphData, JsonLdGraphNode } from '@/lib/json-ld-types';
import {
  buildFaqPageNode,
  buildStorefrontOrganizationProvider,
  buildStorefrontServiceArea,
  STOREFRONT_SCHEMA_CONTEXT,
  trimTrailingSlash,
} from './build-storefront-service-area';
import { REPAIRS_TRUST_FAQ_ITEMS } from './repairs-trust-faq';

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
  const areaServed = buildStorefrontServiceArea(
    input.isOgabassey,
    input.country
  );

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
      provider: buildStorefrontOrganizationProvider(
        input.merchantName,
        baseUrl
      ),
      areaServed,
    },
  ];

  if (input.includeFaq) {
    graph.push(buildFaqPageNode(`${repairsUrl}#faq`, REPAIRS_TRUST_FAQ_ITEMS));
  }

  return {
    '@context': STOREFRONT_SCHEMA_CONTEXT,
    '@graph': graph,
  };
}
