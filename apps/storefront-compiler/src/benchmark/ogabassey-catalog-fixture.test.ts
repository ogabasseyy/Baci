import { describe, expect, it } from 'vitest';
import { generateOgabasseyBackingCatalog } from './ogabassey-catalog-fixture';

describe('ogabassey-catalog-fixture', () => {
  it('handles zero, unit, and default catalog sizes deterministically with valid IDs, SKUs, stock, and private cost invariants', () => {
    expect(generateOgabasseyBackingCatalog(0)).toEqual([]);

    const single = generateOgabasseyBackingCatalog(1);
    expect(single).toHaveLength(1);
    expect(single[0]?.id).toBe('prod_1');
    expect(single[0]?.categoryId).toBe(`cat_${single[0]?.categorySlug}`);
    expect(single[0]?.isPublished).toBe(true);
    expect(single[0]?.variants).toHaveLength(2);
    expect(single[0]?.variants[0]?.stockQty).toBe(0);
    expect(single[0]?.variants[1]?.stockQty).toBeGreaterThan(0);

    const sample = generateOgabasseyBackingCatalog(50);
    expect(sample).toHaveLength(50);
    expect(generateOgabasseyBackingCatalog(50)).toEqual(sample);

    const ids = new Set<string>();
    const slugs = new Set<string>();
    const variantIds = new Set<string>();
    const variantSkus = new Set<string>();
    let unpublishedCount = 0;

    for (const row of sample) {
      ids.add(row.id);
      slugs.add(row.slug);
      if (!row.isPublished) unpublishedCount += 1;
      expect(row.categoryId).toBe(`cat_${row.categorySlug}`);
      expect(row.priceNgn).toBeGreaterThan(0);
      expect(row.costPriceNgn).toBeGreaterThan(0);
      expect(row.costPriceNgn).toBeLessThan(row.priceNgn);
      expect(row.supplierInternalCode).toMatch(/^SUP-LAGOS-\d+$/);
      expect(row.imageUrl).toContain(row.slug);
      for (const variant of row.variants) {
        variantIds.add(variant.id);
        variantSkus.add(variant.sku);
        expect(variant.priceNgn).toBeGreaterThanOrEqual(row.priceNgn);
        expect(variant.costPriceNgn).toBeLessThan(variant.priceNgn);
        expect(variant.stockQty).toBeGreaterThanOrEqual(0);
      }
    }

    expect(ids.size).toBe(50);
    expect(slugs.size).toBe(50);
    expect(variantIds.size).toBe(100);
    expect(variantSkus.size).toBe(100);
    expect(unpublishedCount).toBe(1);
    expect(sample[46]?.isPublished).toBe(false);

    const fullDefault = generateOgabasseyBackingCatalog();
    expect(fullDefault).toHaveLength(2000);
  });
});
