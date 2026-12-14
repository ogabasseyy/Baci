import { describe, expect, it } from 'vitest';
import { resolveSearchRowPurchasability } from './resolve-search-row-purchasability';

describe('resolveSearchRowPurchasability serialized_strict available_units authority', () => {
  const parentProduct = {
    id: 'prod-1',
    name: 'iPhone 16 Pro',
    condition: 'new',
    price: 1_450_000,
    has_variants: true,
    has_condition_offers: false,
    manage_stock: true,
    stock: 5,
    stock_quantity: 5,
  };

  it('treats available_units as authoritative over stale scalar stock_quantity on serialized_strict variants in both mismatch directions', () => {
    const result = resolveSearchRowPurchasability({
      product: parentProduct as never,
      baseCondition: 'new',
      condition: '',
      variants: [
        {
          id: 'v-zero-units-positive-scalar',
          product_id: 'prod-1',
          attributes: { storage: '256GB' },
          effective_policy: 'serialized_strict',
          available_units: 0,
          stock_quantity: 5,
          price_override: 1_400_000,
        },
        {
          id: 'v-positive-units-zero-scalar',
          product_id: 'prod-1',
          attributes: { storage: '512GB' },
          effective_policy: 'serialized_strict',
          available_units: 2,
          stock_quantity: 0,
          price_override: 1_600_000,
        },
      ],
      offers: [],
    });

    expect(result.availableVariants.map((variant) => variant.id)).toEqual([
      'v-positive-units-zero-scalar',
    ]);
    expect(result.pricedOptions).toEqual([
      { price: 1_600_000, condition: 'new' },
    ]);
  });
});
