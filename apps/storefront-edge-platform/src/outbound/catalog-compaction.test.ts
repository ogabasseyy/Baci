import { describe, expect, it } from 'vitest';
import { overlayRevealsOmittedPurchasableVariant } from './catalog-compaction';
import { sanitizePublicCatalogEnvelope } from './catalog-overlay';
import { MAX_OUTBOUND_RESPONSE_BYTES } from './supabase-rpc';

describe('compactCatalogEnvelopeWithinBudget', () => {
  it('compacts a 48-product catalog search with multi-kilobyte descriptions below 256 KiB and flags newly purchasable omitted variants', () => {
    const merchantId = '11111111-1111-4111-8111-111111111111';
    const products = Array.from({ length: 48 }, (_, idx) => ({
      id: `prod-${idx}`,
      slug: `orbit-phone-${idx}`,
      name: `Orbit Phone ${idx}`,
      priceNgn: 850_000,
      currency: 'NGN',
      inStock: true,
      available: true,
      shortSpecs: 's'.repeat(2_000),
      description: 'd'.repeat(12_000),
      variants: [],
    }));
    const sanitized = sanitizePublicCatalogEnvelope(
      {
        merchantId,
        generation: 3,
        availabilityGeneration: 7,
        products,
        facets: { brands: [], conditions: [], totalMatches: 48 },
      },
      'search',
      { expectedMerchantId: merchantId }
    );
    const bytes = new TextEncoder().encode(
      JSON.stringify(sanitized)
    ).byteLength;
    expect(bytes).toBeLessThanOrEqual(MAX_OUTBOUND_RESPONSE_BYTES);
    expect((sanitized.products as unknown[]).length).toBe(48);
    expect(
      overlayRevealsOmittedPurchasableVariant(
        {
          product: {
            id: 'prod-1',
            variants: [{ id: 'v-1', inStock: false, available: false }],
          },
        },
        {
          products: [
            {
              id: 'prod-1',
              inStock: true,
              available: true,
              variants: [
                { id: 'v-1', inStock: false, available: false },
                { id: 'v-105', inStock: true, available: true },
              ],
            },
          ],
        }
      )
    ).toBe(true);
  });
});
