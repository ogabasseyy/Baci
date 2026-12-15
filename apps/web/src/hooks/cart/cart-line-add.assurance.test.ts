import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/products';
import { applyStorefrontCartLineAdd } from './cart-line-add';

const product = {
  id: 'prod-1',
  merchant_id: 'merch-1',
  name: 'Test Product',
  price: 150000,
  manage_stock: true,
  stock: 10,
} as Product;

const assurance = {
  smartCartProEnabled: true,
  merchantSlug: 'ogabassey',
  hasQuizVoucher: false,
  shippingInsuranceEnabled: true,
};

const openCaps = { cappedOfferAllocation: undefined, strictPool: undefined };

describe('applyStorefrontCartLineAdd assurance rules', () => {
  it('excludes accessories and sub-threshold items from default assurance', () => {
    const accessory = {
      ...product,
      id: 'acc-1',
      name: '20W USB-C Charger',
      category: 'Accessories',
      price: 150000,
    } as Product;
    const subThreshold = {
      ...product,
      id: 'low-1',
      name: 'Feature Phone',
      price: 25000,
    } as Product;

    const accessoryResult = applyStorefrontCartLineAdd({
      previousCart: [],
      product: accessory,
      productForCart: accessory,
      normalizedOptions: undefined,
      quantity: 1,
      caps: openCaps,
      assurance,
    });
    const subThresholdResult = applyStorefrontCartLineAdd({
      previousCart: [],
      product: subThreshold,
      productForCart: subThreshold,
      normalizedOptions: undefined,
      quantity: 1,
      caps: openCaps,
      assurance,
    });

    expect(accessoryResult[0].hasAssurance).toBe(false);
    expect(subThresholdResult[0].hasAssurance).toBe(false);
  });

  it('evaluates default assurance against effective Santa offer price', () => {
    const thresholdPhone = {
      ...product,
      id: 'phone-100k',
      name: 'Edge Phone',
      price: 100_000,
      slug: 'edge-phone',
      max_discount_percentage: 5,
    } as Product;

    const result = applyStorefrontCartLineAdd({
      previousCart: [],
      product: thresholdPhone,
      productForCart: thresholdPhone,
      currency: 'NGN',
      normalizedOptions: {
        santaOffer: {
          santaOfferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          productId: thresholdPhone.id,
          slug: 'edge-phone',
          name: thresholdPhone.name,
          catalogPrice: 100_000,
          grantedPrice: 98_000,
          currency: 'NGN',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      },
      quantity: 1,
      caps: openCaps,
      assurance,
    });

    expect(result[0]).toMatchObject({
      negotiatedPrice: 98_000,
      hasAssurance: false,
    });
  });
});
