import type { JsonLdGraphNode } from '@/lib/json-ld-types';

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
