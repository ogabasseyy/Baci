import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/products';
import { resolveUniformProductSchemaWeightKg } from './resolve-uniform-product-schema-weight-kg';

function makeBaseProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-1',
    name: 'iPhone 16',
    description: 'Smartphone',
    status: 'active',
    price: 950_000,
    manage_stock: true,
    stock: 5,
    weight_value: 0.4,
    weight_unit: 'kg',
    image: '',
    imageLarge: '',
    imageHint: '',
    brand: 'Apple',
    gtin: '',
    mpn: '',
    ...overrides,
  };
}

describe('resolveUniformProductSchemaWeightKg', () => {
  it('returns uniform parent weight when same-weight color/storage variants inherit parent weight', () => {
    const product = makeBaseProduct({
      variants: [
        {
          id: 'v-black',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          attributes: { color: 'Black', storage: '128GB' },
          stock_quantity: 3,
        },
        {
          id: 'v-blue',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          attributes: { color: 'Blue', storage: '128GB' },
          stock_quantity: 2,
        },
      ],
    });

    expect(resolveUniformProductSchemaWeightKg(product)).toBe(0.4);
  });

  it('returns null when same-priced purchasable variants have differing weights or pack sizes', () => {
    const differingVariantWeights = makeBaseProduct({
      variants: [
        {
          id: 'v-500g',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          attributes: { weight: '500g' },
          stock_quantity: 3,
        },
        {
          id: 'v-2kg',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          attributes: { weight: '2kg' },
          stock_quantity: 3,
        },
      ],
    });
    expect(
      resolveUniformProductSchemaWeightKg(differingVariantWeights)
    ).toBeNull();

    const differingExplicitFields = makeBaseProduct({
      variants: [
        {
          id: 'v-light',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          attributes: { edition: 'Standard' },
          stock_quantity: 3,
          weight_value: 0.4,
          weight_unit: 'kg',
        } as NonNullable<Product['variants']>[number],
        {
          id: 'v-heavy',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          attributes: { edition: 'Collector Box' },
          stock_quantity: 3,
          weight_value: 2.5,
          weight_unit: 'kg',
        } as NonNullable<Product['variants']>[number],
      ],
    });
    expect(
      resolveUniformProductSchemaWeightKg(differingExplicitFields)
    ).toBeNull();

    const differingPackSizes = makeBaseProduct({
      variants: [
        {
          id: 'v-single',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          attributes: { pack_size: '1 Pack' },
          stock_quantity: 3,
        },
        {
          id: 'v-twin',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          attributes: { pack_size: '2 Pack' },
          stock_quantity: 3,
        },
      ],
    });
    expect(resolveUniformProductSchemaWeightKg(differingPackSizes)).toBeNull();
  });

  it('ignores sold-out heavier variants when in-stock variant matches parent weight, and returns null when variant weight conflicts with parent checkout weight', () => {
    const product = makeBaseProduct({
      weight_value: 0.4,
      weight_unit: 'kg',
      variants: [
        {
          id: 'v-in-stock',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          attributes: { weight: '400g' },
          stock_quantity: 4,
        },
        {
          id: 'v-sold-out',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          attributes: { weight: '5kg' },
          stock_quantity: 0,
        },
      ],
    });

    expect(resolveUniformProductSchemaWeightKg(product)).toBeCloseTo(0.4, 5);

    const conflictingWithCheckoutParent = makeBaseProduct({
      weight_value: 2,
      weight_unit: 'kg',
      variants: [
        {
          id: 'v-in-stock-500g',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          attributes: { weight: '500g' },
          stock_quantity: 4,
        },
      ],
    });
    expect(
      resolveUniformProductSchemaWeightKg(conflictingWithCheckoutParent)
    ).toBeNull();
  });
});
