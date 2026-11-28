import { describe, expect, it } from 'vitest';
import type { Product as CartProduct } from '@/lib/products';
import { buildVariantCartProduct } from './build-variant-cart-product';
import type { CriticalCartProductInput } from './critical-cart-product';
import type { ResolvedCriticalVariantSelection } from './critical-commerce-selection';

function createBaseCartProduct(
  overrides: Partial<CriticalCartProductInput> = {}
): CriticalCartProductInput {
  return {
    id: 'prod-1',
    name: 'iPhone 17 Pro Max',
    price: '₦1,500,000',
    compare_at_price: 1650000,
    condition: 'New',
    image: 'https://cdn.ogabassey.com/base.jpg',
    imageLarge: 'https://cdn.ogabassey.com/base-large.jpg',
    manage_stock: true,
    stock: 10,
    ...overrides,
  } as CriticalCartProductInput;
}

describe('buildVariantCartProduct', () => {
  it('returns the original object when selection is null and all variants already have merchant_id and product_id', () => {
    const fullProduct = {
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
    } as CartProduct;

    const result = buildVariantCartProduct(fullProduct, null);

    expect(result).toBe(fullProduct);
  });

  it('backfills missing merchant_id and product_id when selection is null on trimmed variants', () => {
    const trimmedProduct = createBaseCartProduct({
      variants: [
        {
          id: 'var-1',
          attributes: {},
          price_override: 1550000,
          stock_quantity: 5,
        },
        {
          id: 'var-2',
          merchant_id: 'merchant-2',
          product_id: 'custom-prod',
          attributes: {},
          price_override: 1600000,
          stock_quantity: 3,
        } as unknown as NonNullable<
          CriticalCartProductInput['variants']
        >[number],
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

    const selection = {
      variant: {
        id: 'var-1',
        attributes: {},
        price_override: 1700000,
        stock_quantity: 2,
        primary_image: 'https://cdn.ogabassey.com/variant-primary.jpg',
      },
      price: '₦1,700,000',
      compareAtPrice: 1850000,
      condition: 'Used',
    } as unknown as ResolvedCriticalVariantSelection;

    const result = buildVariantCartProduct(baseProduct, selection);

    expect(result).not.toHaveProperty('variants');
    expect(result.price).toBe('₦1,700,000');
    expect(result.compare_at_price).toBe(1850000);
    expect(result.condition).toBe('Used');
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

    const selection = {
      variant: {
        id: 'var-2',
        attributes: {},
        price_override: 1600000,
        stock_quantity: 4,
        images: ['https://cdn.ogabassey.com/fallback-0.jpg'],
      },
      price: '₦1,600,000',
    } as unknown as ResolvedCriticalVariantSelection;

    const result = buildVariantCartProduct(baseProduct, selection);

    expect(result.image).toBe('https://cdn.ogabassey.com/fallback-0.jpg');
    expect(result.imageLarge).toBe('https://cdn.ogabassey.com/fallback-0.jpg');
    expect(result.compare_at_price).toBe(1650000);
    expect(result.condition).toBe('New');
  });
});
