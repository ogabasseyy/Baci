import type { JsonLdGraphNode } from '@/lib/json-ld-types';

export const STOREFRONT_SCHEMA_CONTEXT = 'https://schema.org';

export interface StorefrontFaqItem {
  readonly question: string;
  readonly answer: string;
}

export type StorefrontServiceArea =
  | { '@type': 'Country'; name: string }
  | [{ '@type': 'City'; name: 'Lagos' }, { '@type': 'Country'; name: string }];

/** Remove trailing slashes from storefront base and page URLs for JSON-LD @id values. */
export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** Build the shared Organization provider node linked to the storefront root entity. */
export function buildStorefrontOrganizationProvider(
  merchantName: string,
  baseUrl: string
): JsonLdGraphNode {
  return {
    '@type': 'Organization',
    '@id': `${baseUrl}/#online-store`,
    name: merchantName,
    url: baseUrl,
  };
}

/** Normalize merchant country and return Ogabassey Lagos + Country areaServed policy. */
export function buildStorefrontServiceArea(
  isOgabassey: boolean,
  country?: string | null
): StorefrontServiceArea {
  const countryCode = country?.trim() || 'NG';
  if (isOgabassey && countryCode.toUpperCase() === 'NG') {
    return [
      { '@type': 'City', name: 'Lagos' },
      { '@type': 'Country', name: countryCode },
    ];
  }
  return { '@type': 'Country', name: countryCode };
}

/** Build a schema.org FAQPage node from visible question/answer pairs. */
export function buildFaqPageNode(
  id: string,
  items: readonly StorefrontFaqItem[]
): JsonLdGraphNode {
  return {
    '@type': 'FAQPage',
    '@id': id,
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };
}
