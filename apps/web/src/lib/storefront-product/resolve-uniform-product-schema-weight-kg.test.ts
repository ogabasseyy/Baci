import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/products';
import {
  CHECKOUT_DEFAULT_PRODUCT_WEIGHT_KG,
  resolveProductSchemaWeightBoundsKg,
  resolveUniformProductSchemaWeightKg,
} from './resolve-uniform-product-schema-weight-kg';

function makeBaseProduct(
  overrides: Partial<Omit<Product, 'weight_value'>> & {
    weight_value?: number | null;
  } = {}
): Product {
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
    ...(overrides as Partial<Product>),
  };
}

describe('resolveUniformProductSchemaWeightKg & resolveProductSchemaWeightBoundsKg', () => {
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
    expect(resolveProductSchemaWeightBoundsKg(product)).toEqual({
      minWeightKg: 0.4,
      maxWeightKg: 0.4,
    });
  });

  it('matches live checkout 1 kg default when catalog weight_value is null across single, condition-offer, and multi-variant products', () => {
    const nullWeightMultiVariant = makeBaseProduct({
      weight_value: null,
      weight_unit: 'kg',
      manage_stock: false,
      stock: 0,
      product_key_specs: { weight_g: 174 },
      variants: [
        {
          id: 'v-128',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          price_override: 397_727.28,
          attributes: { color: 'Midnight', storage: '128GB' },
          stock_quantity: 4,
        },
        {
          id: 'v-256',
          product_id: 'prod-1',
          merchant_id: 'm-1',
          price_override: 437_500,
          attributes: { color: 'Starlight', storage: '256GB' },
          stock_quantity: 2,
        },
      ],
    });

    expect(resolveUniformProductSchemaWeightKg(nullWeightMultiVariant)).toBe(
      CHECKOUT_DEFAULT_PRODUCT_WEIGHT_KG
    );
    expect(resolveProductSchemaWeightBoundsKg(nullWeightMultiVariant)).toEqual({
      minWeightKg: 1,
      maxWeightKg: 1,
    });

    const conditionOfferProduct = makeBaseProduct({
      weight_value: null,
      manage_stock: true,
      stock: 0,
      stock_quantity: 0,
      offers: [
        {
          id: 'off-used',
          condition: 'used',
          price: 420_000,
          stock_quantity: 3,
        },
      ],
    });
    expect(resolveUniformProductSchemaWeightKg(conditionOfferProduct)).toBe(1);

    const heavySpecNullCatalogWeight = makeBaseProduct({
      weight_value: null,
      product_key_specs: { weight_g: 3_800 },
    });
    expect(
      resolveProductSchemaWeightBoundsKg(heavySpecNullCatalogWeight)
    ).toEqual({
      minWeightKg: 1,
      maxWeightKg: 3.8,
    });
    expect(
      resolveUniformProductSchemaWeightKg(heavySpecNullCatalogWeight)
    ).toBeNull();

    const malformedNonNullWeight = makeBaseProduct({
      weight_value: -2,
      weight_unit: 'kg',
    });
    expect(
      resolveProductSchemaWeightBoundsKg(malformedNonNullWeight)
    ).toBeNull();
  });

  it('resolves upper-bound weight spans across differing explicit variant weights while rejecting unweighed pack/bundle axes', () => {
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
    expect(resolveProductSchemaWeightBoundsKg(differingVariantWeights)).toEqual(
      {
        minWeightKg: 0.4,
        maxWeightKg: 2,
      }
    );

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
    expect(resolveProductSchemaWeightBoundsKg(differingExplicitFields)).toEqual(
      {
        minWeightKg: 0.4,
        maxWeightKg: 2.5,
      }
    );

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
    expect(resolveProductSchemaWeightBoundsKg(differingPackSizes)).toBeNull();
  });

  it('ignores sold-out heavier variants and preserves checkout parent ceiling when variant weight is lighter than parent', () => {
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
    expect(
      resolveProductSchemaWeightBoundsKg(conflictingWithCheckoutParent)
    ).toEqual({
      minWeightKg: 0.5,
      maxWeightKg: 2,
    });
  });
});
