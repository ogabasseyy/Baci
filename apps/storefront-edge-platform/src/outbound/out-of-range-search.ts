import { sanitizePublicCatalogEnvelope } from './catalog-overlay';

export function buildOutOfRangeSearchEnvelope(
  merchantId: string,
  generation: number,
  availabilityGeneration: number
) {
  return sanitizePublicCatalogEnvelope(
    {
      merchantId,
      generation,
      availabilityGeneration,
      title: null,
      categoryExists: true,
      products: [],
      facets: { brands: [], conditions: [], totalMatches: 0 },
    },
    'search',
    { expectedMerchantId: merchantId }
  );
}
