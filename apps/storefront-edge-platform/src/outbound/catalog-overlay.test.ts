import { describe, expect, it } from 'vitest';
import {
  applyAvailabilityOverlayToEnvelope,
  readBoundedResponseJson,
  sanitizePublicCatalogEnvelope,
} from './catalog-overlay';

describe('catalog-overlay', () => {
  it('strips cost_price and wholesale fields, pins requested variantId past 100 variants, and enforces 256 KiB cap', async () => {
    const raw = {
      merchantId: '11111111-1111-4111-8111-111111111111',
      generation: 3,
      availabilityGeneration: 5,
      internalNote: 'drop-me',
      product: {
        id: '22222222-2222-4222-8222-222222222222',
        slug: 'orbit-pro',
        name: 'Orbit Pro',
        price: 850_000,
        priceNgn: 850_000,
        cost_price: 500_000,
        costPrice: 500_000,
        available: true,
        inStock: true,
        variants: Array.from({ length: 120 }, (_, idx) => ({
          id: `var-${idx}`,
          sku: `SKU-${idx}`,
          label: `Option ${idx}`,
          price: 850_000,
          priceNgn: 850_000,
          cost_price: 490_000,
          available: true,
          inStock: true,
        })),
      },
    };

    const clean = sanitizePublicCatalogEnvelope(raw, 'product', {
      preferredVariantId: 'var-115',
    });
    const serialized = JSON.stringify(clean);
    expect(serialized).not.toContain('cost_price');
    expect(serialized).not.toContain('costPrice');
    expect(serialized).not.toContain('internalNote');

    const prod = clean.product as { variants: Array<{ id: string }> };
    expect(prod.variants).toHaveLength(100);
    expect(prod.variants.some((v) => v.id === 'var-115')).toBe(true);

    // Without preferredVariantId, purchasable variants past index 100 are preserved ahead of unavailable ones
    const mostlySoldOut = sanitizePublicCatalogEnvelope(
      {
        merchantId: '11111111-1111-4111-8111-111111111111',
        generation: 3,
        availabilityGeneration: 5,
        product: {
          ...raw.product,
          variants: Array.from({ length: 105 }, (_, idx) => ({
            id: `v-${idx}`,
            sku: `S-${idx}`,
            label: `Opt ${idx}`,
            price: 100,
            available: idx === 104,
            inStock: idx === 104,
            internalPadding: 'p'.repeat(3_500),
          })),
        },
      },
      'product'
    );
    const compactedVars = (
      mostlySoldOut.product as { variants: Array<{ id: string }> }
    ).variants;
    expect(compactedVars[0]?.id).toBe('v-104');

    const overlaid = applyAvailabilityOverlayToEnvelope(clean, {
      generation: 3,
      availabilityGeneration: 6,
      products: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          inStock: false,
          available: false,
          variants: [{ id: 'var-115', inStock: false, available: false }],
        },
      ],
    });
    expect(overlaid.availabilityGeneration).toBe(6);
    expect((overlaid.product as { available: boolean }).available).toBe(false);

    // Preserves distinct inStock=false / available=true flags on backorderable or untracked-stock variants
    const backorderOverlaid = applyAvailabilityOverlayToEnvelope(clean, {
      generation: 3,
      availabilityGeneration: 7,
      products: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          inStock: false,
          available: true,
          variants: [{ id: 'var-115', inStock: false, available: true }],
        },
      ],
    });
    const backorderVar = (
      backorderOverlaid.product as {
        variants: Array<{ id: string; inStock: boolean; available: boolean }>;
      }
    ).variants.find((v) => v.id === 'var-115');
    expect(backorderVar).toMatchObject({ inStock: false, available: true });

    const hugeStream = new Response('x'.repeat(300_000));
    await expect(readBoundedResponseJson(hugeStream)).rejects.toThrow(
      'OUTBOUND_RESPONSE_OVERSIZE'
    );

    // Fails closed if expectedMerchantId is set and upstream envelope omits or mismatches merchantId
    expect(() =>
      sanitizePublicCatalogEnvelope({ generation: 1, products: [] }, 'search', {
        expectedMerchantId: '11111111-1111-4111-8111-111111111111',
      })
    ).toThrow('CROSS_TENANT_ENVELOPE_MISMATCH');
    expect(() =>
      sanitizePublicCatalogEnvelope(
        { merchantId: 12345, generation: 1, products: [] },
        'search',
        { expectedMerchantId: '11111111-1111-4111-8111-111111111111' }
      )
    ).toThrow('CROSS_TENANT_ENVELOPE_MISMATCH');
  });
});
