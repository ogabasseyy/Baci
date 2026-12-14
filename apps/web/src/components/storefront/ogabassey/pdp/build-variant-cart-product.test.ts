import { describe, expect, it } from 'vitest';
import type { Product as CartProduct, ProductVariant } from '@/lib/products';
import { buildVariantCartProduct } from './build-variant-cart-product';
import type { CriticalCartProduct } from './critical-cart-product';
import type { ResolvedCriticalVariantSelection } from './critical-commerce-selection';

function createBaseCartProduct(
  overrides: Partial<CriticalCartProduct> = {}
): CriticalCartProduct {
  return {
    brand: 'Apple',
    compare_at_price: 1650000,
    condition: 'new',
    description: 'iPhone 17 Pro Max',
    gtin: '',
    id: 'prod-1',
    image: 'https://cdn.ogabassey.com/base.jpg',
    imageHint: 'iPhone 17 Pro Max',
    imageLarge: 'https://cdn.ogabassey.com/base-large.jpg',
    manage_stock: true,
    mpn: 'iphone-17-pro-max',
    name: 'iPhone 17 Pro Max',
    price: 1500000,
    status: 'active',
    stock: 10,
    ...overrides,
  };
}

describe('buildVariantCartProduct', () => {
  it('returns the original object when selection is null and all variants already have merchant_id and product_id', () => {
    const fullProduct: CartProduct = {
      ...createBaseCartProduct(),
      variants: [
        {
          id: 'var-1',
          merchant_id: 'merchant-1',
          product_id: 'prod-1',
          attributes: {},
          price_override: 1550000,
          stock_quantity: 5,
        },
      ],
    };

    const result = buildVariantCartProduct(fullProduct, null);

    expect(result).toBe(fullProduct);
  });

  it('backfills missing merchant_id and product_id when selection is null on trimmed variants', () => {
    const existingVariant: ProductVariant = {
      id: 'var-2',
      merchant_id: 'merchant-2',
      product_id: 'custom-prod',
      attributes: {},
      price_override: 1600000,
      stock_quantity: 3,
    };

    const trimmedProduct = createBaseCartProduct({
      variants: [
        {
          id: 'var-1',
          attributes: {},
          price_override: 1550000,
          stock_quantity: 5,
        },
        existingVariant,
      ],
    });

    const result = buildVariantCartProduct(trimmedProduct, null);

    expect(result).not.toBe(trimmedProduct);
    expect(result.variants).toEqual([
      expect.objectContaining({
        id: 'var-1',
        merchant_id: '',
        product_id: 'prod-1',
      }),
      expect.objectContaining({
        id: 'var-2',
        merchant_id: 'merchant-2',
        product_id: 'custom-prod',
      }),
    ]);
  });

  it('omits variants and projects selected variant price, condition, image, and inventory', () => {
    const baseProduct = createBaseCartProduct({
      variants: [
        {
          id: 'var-1',
          attributes: {},
          price_override: 1700000,
          stock_quantity: 2,
          primary_image: 'https://cdn.ogabassey.com/variant-primary.jpg',
        },
      ],
    });

    const selection: ResolvedCriticalVariantSelection = {
      attributes: {},
      variant: {
        id: 'var-1',
        attributes: {},
        price_override: 1700000,
        stock_quantity: 2,
        primary_image: 'https://cdn.ogabassey.com/variant-primary.jpg',
      },
      price: 1700000,
      compareAtPrice: 1850000,
      condition: 'used',
    };

    const result = buildVariantCartProduct(baseProduct, selection);

    expect(result).not.toHaveProperty('variants');
    expect(result).toMatchObject({ cartImageSelection: { variantId: 'var-1' } });
    expect(result.price).toBe(1700000);
    expect(result.compare_at_price).toBe(1850000);
    expect(result.condition).toBe('used');
    expect(result.image).toBe('https://cdn.ogabassey.com/variant-primary.jpg');
    expect(result.imageLarge).toBe(
      'https://cdn.ogabassey.com/variant-primary.jpg'
    );
    expect(result.stock).toBe(2);
  });

  it('falls back to variant images[0] or base product image/condition/compare_at_price when omitted on selection', () => {
    const baseProduct = createBaseCartProduct({
      variants: [
        {
          id: 'var-2',
          attributes: {},
          price_override: 1600000,
          stock_quantity: 4,
        },
      ],
    });

    const selection: ResolvedCriticalVariantSelection = {
      attributes: {},
      variant: {
        id: 'var-2',
        attributes: {},
        price_override: 1600000,
        stock_quantity: 4,
        images: ['https://cdn.ogabassey.com/fallback-0.jpg'],
      },
      price: 1600000,
    };

    const result = buildVariantCartProduct(baseProduct, selection);

    expect(result.price).toBe(1600000);
    expect(result.image).toBe('https://cdn.ogabassey.com/fallback-0.jpg');
    expect(result.imageLarge).toBe('https://cdn.ogabassey.com/fallback-0.jpg');
    expect(result.compare_at_price).toBe(1650000);
    expect(result.condition).toBe('new');
  });
});

it('never flashes the parent image when a selected colour has no valid photo', () => {
  const product = createBaseCartProduct();
  const selection = {
    attributes: { color: 'Yellow' },
    variant: {
      id: 'var-3',
      attributes: { color: 'Yellow' },
      stock_quantity: 2,
      primary_image: 'javascript:bad',
    },
    price: 1500000,
  };
  const result = buildVariantCartProduct(product, selection);
  expect(result.image).toBe('/placeholder.png');
  expect(result.imageLarge).toBe('/placeholder.png');
  expect(result.cartImageSelection).toBeUndefined();
});
