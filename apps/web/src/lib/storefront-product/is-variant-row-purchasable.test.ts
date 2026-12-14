import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/products';
import { isVariantRowPurchasable } from './is-variant-row-purchasable';

const BASE_PRODUCT: Product = {
  id: 'prod-1',
  name: 'iPhone 15',
  description: 'Phone',
  status: 'active',
  price: 1000000,
  manage_stock: true,
  stock: 2,
  image: 'https://cdn.example.com/p.jpg',
  imageLarge: 'https://cdn.example.com/p.jpg',
  imageHint: 'phone',
  brand: 'Apple',
  gtin: '',
  mpn: '',
};

describe('isVariantRowPurchasable', () => {
  it('treats unmanaged parent stock or positive child stock as purchasable', () => {
    expect(
      isVariantRowPurchasable(
        { ...BASE_PRODUCT, manage_stock: false, stock: 0 },
        { stock_quantity: 0 }
      )
    ).toBe(true);
    expect(isVariantRowPurchasable(BASE_PRODUCT, { stock_quantity: 1 })).toBe(
      true
    );
    expect(isVariantRowPurchasable(BASE_PRODUCT, { stock_quantity: 0 })).toBe(
      false
    );
    // Out-of-stock managed parent with stock_quantity: undefined falls through to parent stock
    expect(
      isVariantRowPurchasable(
        { ...BASE_PRODUCT, manage_stock: true, stock: 0, stock_quantity: 0 },
        { stock_quantity: undefined }
      )
    ).toBe(false);
    expect(
      isVariantRowPurchasable(
        { ...BASE_PRODUCT, manage_stock: true, stock: 3 },
        { stock_quantity: undefined }
      )
    ).toBe(true);
  });

  it('delegates explicitly tracked serialized or standard variants to public inventory rules', () => {
    expect(
      isVariantRowPurchasable(BASE_PRODUCT, {
        effective_policy: 'serialized_strict',
        available_units: 0,
        stock_quantity: null,
      })
    ).toBe(false);
    expect(
      isVariantRowPurchasable(BASE_PRODUCT, {
        effective_policy: 'serialized_strict',
        available_units: 1,
        stock_quantity: null,
      })
    ).toBe(true);
  });
});
