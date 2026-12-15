import { resolveCatalogProductAvailability } from '@baci/shared/lib/product-inventory';
import { describe, expect, it } from 'vitest';
import { hasInvalidMcpTrackedStock } from './has-invalid-mcp-tracked-stock';

describe('hasInvalidMcpTrackedStock', () => {
  it('accepts serialized_strict variants with finite available_units when scalar stock_quantity is null', () => {
    const effectiveProduct = { manage_stock: true, has_variants: true };
    expect(
      hasInvalidMcpTrackedStock({
        product: effectiveProduct,
        effectiveProduct,
        baseAvailability: resolveCatalogProductAvailability(effectiveProduct),
        variants: [
          {
            effective_policy: 'serialized_strict',
            available_units: 2,
            stock_quantity: null,
          },
        ],
        conditionOffers: [],
      })
    ).toBe(false);
  });

  it('rejects non-serialized tracked variants whose scalar stock_quantity is missing', () => {
    const effectiveProduct = { manage_stock: true, has_variants: true };
    expect(
      hasInvalidMcpTrackedStock({
        product: effectiveProduct,
        effectiveProduct,
        baseAvailability: resolveCatalogProductAvailability(effectiveProduct),
        variants: [{ effective_policy: 'off', stock_quantity: null }],
        conditionOffers: [],
      })
    ).toBe(true);
  });
});
