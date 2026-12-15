import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/products';
import { productSchemaOfferShippingEligibility } from './product-schema-offer-shipping-eligibility';

const baseProduct = {
  id: 'prod-1',
  name: 'iPhone 15',
  description: 'Phone',
  status: 'active',
  price: 950_000,
  manage_stock: true,
  stock: 5,
  image: '',
  imageLarge: '',
  imageHint: '',
  brand: 'Apple',
  gtin: '',
  mpn: '',
} as Product;

describe('productSchemaOfferShippingEligibility', () => {
  it('marks only purchasable in-stock variants, condition offers, and base products eligible for OfferShippingDetails', () => {
    expect(
      productSchemaOfferShippingEligibility.isVariantOfferEligible(
        baseProduct,
        {
          id: 'v-in',
          product_id: 'prod-1',
          merchant_id: 'm1',
          attributes: { storage: '128GB' },
          stock_quantity: 3,
        }
      )
    ).toBe(true);
    expect(
      productSchemaOfferShippingEligibility.isVariantOfferEligible(
        baseProduct,
        {
          id: 'v-out',
          product_id: 'prod-1',
          merchant_id: 'm1',
          attributes: { storage: '256GB' },
          stock_quantity: 0,
        }
      )
    ).toBe(false);
    expect(
      productSchemaOfferShippingEligibility.isConditionOfferEligible(
        baseProduct,
        {
          id: 'o-in',
          condition: 'used',
          price: 800_000,
          stock_quantity: 2,
        }
      )
    ).toBe(true);
    expect(
      productSchemaOfferShippingEligibility.isConditionOfferEligible(
        baseProduct,
        {
          id: 'o-out',
          condition: 'used',
          price: 800_000,
          stock_quantity: 0,
        }
      )
    ).toBe(false);
    expect(
      productSchemaOfferShippingEligibility.isBaseProductOfferEligible(
        baseProduct
      )
    ).toBe(true);
    expect(
      productSchemaOfferShippingEligibility.isBaseProductOfferEligible({
        ...baseProduct,
        stock: 0,
        stock_quantity: 0,
      })
    ).toBe(false);
    expect(
      productSchemaOfferShippingEligibility.isVariantVerifiedInStock(
        { ...baseProduct, manage_stock: false },
        {
          id: 'v-untracked-zero',
          product_id: 'prod-1',
          merchant_id: 'm1',
          attributes: { storage: '128GB' },
          stock_quantity: 0,
        }
      )
    ).toBe(false);
    expect(
      productSchemaOfferShippingEligibility.isBaseProductOfferEligible({
        ...baseProduct,
        status: 'archived',
        stock: 10,
      })
    ).toBe(false);
  });
});
