import { describe, expect, it } from 'vitest';
import {
  cachedEnvelopeSatisfiesPreferredVariant,
  compactCatalogEnvelopeWithinBudget,
  overlayRevealsOmittedPurchasableVariant,
} from './catalog-compaction';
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

  it('drops unavailable variants before purchasable ones during >256 KiB emergency compaction so in-stock variants are never omitted', () => {
    const merchantId = '11111111-1111-4111-8111-111111111111';
    const richVariants = [
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `v-oos-${i}`,
        sku: `SKU-OOS-${i}-${'X'.repeat(60)}`,
        priceNgn: 500_000 + i,
        inStock: false,
        available: false,
        attributes: { color: `Out-${i}-${'Z'.repeat(60)}`, storage: '128GB' },
      })),
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `v-avail-${i}`,
        sku: `SKU-AVAIL-${i}`,
        priceNgn: 500_000 + i,
        inStock: true,
        available: true,
        attributes: { color: `Color-${i}`, storage: '256GB' },
      })),
    ];
    const products = Array.from({ length: 48 }, (_, idx) => ({
      id: `prod-${idx}`,
      slug: `orbit-pro-${idx}`,
      name: `Orbit Pro Max ${idx}`,
      priceNgn: 500_000,
      currency: 'NGN',
      inStock: true,
      available: true,
      shortSpecs: 'x'.repeat(2_000),
      description: 'y'.repeat(8_000),
      variants: richVariants,
    }));

    const compacted = compactCatalogEnvelopeWithinBudget({
      merchantId,
      generation: 4,
      availabilityGeneration: 9,
      products,
      facets: { brands: [], conditions: [], totalMatches: 48 },
    });
    const bytes = new TextEncoder().encode(
      JSON.stringify(compacted)
    ).byteLength;
    expect(bytes).toBeLessThanOrEqual(MAX_OUTBOUND_RESPONSE_BYTES);
    const firstProd = (
      compacted.products as Array<{
        description?: string;
        variants: Array<{ id: string; available: boolean }>;
      }>
    )[0];
    expect(firstProd?.description).toBeUndefined();
    expect(firstProd?.variants).toHaveLength(16);
    expect(firstProd?.variants.every((v) => v.available)).toBe(true);

    // 60-variant product reaching Pass 2 emergency compaction preserves preferredVariantId='v-59' ahead of the 50-variant cap
    const sixtyVariants = Array.from({ length: 60 }, (_, i) => ({
      id: `v-${i}`,
      sku: `SKU-${i}`,
      label: `${'L'.repeat(4_300)}-${i}`,
      priceNgn: 800_000 + i,
      inStock: true,
      available: true,
    }));
    const singleSanitized = sanitizePublicCatalogEnvelope(
      {
        merchantId,
        generation: 1,
        availabilityGeneration: 1,
        product: {
          id: 'prod-60',
          slug: 'orbit-60',
          name: 'Orbit 60',
          description: 'D'.repeat(20_000),
          shortSpecs: 'S'.repeat(4_000),
          variants: sixtyVariants,
        },
      },
      'product',
      { expectedMerchantId: merchantId, preferredVariantId: 'v-59' }
    );
    const singleVars = (
      singleSanitized.product as { variants: Array<{ id: string }> }
    ).variants;
    expect(singleVars).toHaveLength(50);
    expect(singleVars[0]?.id).toBe('v-59');
    expect(
      cachedEnvelopeSatisfiesPreferredVariant(singleSanitized, {
        preferredSku: 'sku-59',
      })
    ).toBe(true);
    expect(
      cachedEnvelopeSatisfiesPreferredVariant(singleSanitized, {
        preferredSku: 'SKU-55',
      })
    ).toBe(false);
  });
});
