import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/products';
import { applyStorefrontCartLineAdd } from './cart-line-add';
import type { AddToCartOptions, CartItem } from './cart-types';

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

describe('applyStorefrontCartLineAdd', () => {
  it('checks the cart currency when committing a Santa line', () => {
    const santaProduct = {
      ...product,
      price: 100,
      slug: 'phone',
      max_discount_percentage: 2,
    };
    const previousCart: CartItem[] = [];
    const input = {
      previousCart,
      product: santaProduct,
      productForCart: santaProduct,
      normalizedOptions: {
        santaOffer: {
          santaOfferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          productId: santaProduct.id,
          slug: santaProduct.slug,
          name: santaProduct.name,
          catalogPrice: 100,
          grantedPrice: 98,
          currency: 'NGN',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      },
      quantity: 1,
      caps: openCaps,
      assurance,
    };
    expect(applyStorefrontCartLineAdd(input)).toBe(previousCart);
    expect(applyStorefrontCartLineAdd({ ...input, currency: 'USD' })).toBe(
      previousCart
    );
    expect(
      applyStorefrontCartLineAdd({ ...input, currency: 'NGN' })
    ).toMatchObject([
      {
        santaOfferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        negotiatedPrice: 98,
        negotiationStatus: 'accepted',
      },
    ]);
  });

  it('appends a fresh line with the default-on assurance choice', () => {
    const result = applyStorefrontCartLineAdd({
      previousCart: [],
      product,
      productForCart: product,
      normalizedOptions: undefined,
      quantity: 2,
      caps: openCaps,
      assurance,
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'prod-1',
      quantity: 2,
      hasAssurance: true,
      negotiationStatus: 'none',
    });
    expect(result[0].cartItemId).toBeTruthy();
  });

  it('merges into the matching line and preserves its stored choices', () => {
    const options = { offerId: 'offer-1' } as AddToCartOptions;
    const fresh = applyStorefrontCartLineAdd({
      previousCart: [],
      product,
      productForCart: product,
      normalizedOptions: options,
      quantity: 1,
      caps: openCaps,
      assurance,
    });
    // The shopper opted out after the first add.
    const optedOut = [{ ...fresh[0], hasAssurance: false }];

    const result = applyStorefrontCartLineAdd({
      previousCart: optedOut,
      product,
      productForCart: product,
      normalizedOptions: options,
      quantity: 2,
      caps: openCaps,
      assurance,
    });

    expect(result).toHaveLength(1);
    expect(result[0].quantity).toBe(3);
    expect(result[0].cartItemId).toBe(fresh[0].cartItemId);
    // Silent merges never flip an explicit opt-out.
    expect(result[0].hasAssurance).toBe(false);
  });

  it('returns the same cart reference when caps keep the previous cart', () => {
    const previousCart: CartItem[] = [];

    const result = applyStorefrontCartLineAdd({
      previousCart,
      product,
      productForCart: product,
      normalizedOptions: { offerId: 'offer-1' } as AddToCartOptions,
      quantity: 1,
      caps: { cappedOfferAllocation: 0, strictPool: undefined },
      assurance,
    });

    expect(result).toBe(previousCart);
  });

  it('refreshes cap metadata on merge so later edits use live values', () => {
    const fresh = applyStorefrontCartLineAdd({
      previousCart: [],
      product,
      productForCart: product,
      normalizedOptions: undefined,
      quantity: 1,
      caps: openCaps,
      assurance,
    });
    // Allocation rose after the first add; the retained line is stale.
    const stale = [{ ...fresh[0], stock: 1, stock_quantity: 1 }];
    const liveProduct = {
      ...product,
      stock: 5,
      stock_quantity: 5,
      inventory_tracking_policy: 'serialized_strict',
    } as Product;

    const result = applyStorefrontCartLineAdd({
      previousCart: stale,
      product,
      productForCart: liveProduct,
      normalizedOptions: undefined,
      quantity: 1,
      caps: openCaps,
      assurance,
    });

    expect(result).toHaveLength(1);
    expect(result[0].quantity).toBe(2);
    expect(result[0].stock).toBe(5);
    expect(result[0].stock_quantity).toBe(5);
  });

  it('preserves pool metadata when the incoming projection omits it', () => {
    const strictProduct = {
      ...product,
      stock: 5,
      stock_quantity: 5,
      inventory_tracking_policy: 'serialized_strict',
    } as Product;
    const fresh = applyStorefrontCartLineAdd({
      previousCart: [],
      product: strictProduct,
      productForCart: strictProduct,
      normalizedOptions: undefined,
      quantity: 1,
      caps: openCaps,
      assurance,
    });
    // A chat/agent partial projection carries no pool fields.
    const partial = {
      ...product,
      stock: 5,
      stock_quantity: undefined,
      inventory_tracking_policy: undefined,
    } as unknown as Product;

    const result = applyStorefrontCartLineAdd({
      previousCart: fresh,
      product: partial,
      productForCart: partial,
      normalizedOptions: undefined,
      quantity: 1,
      caps: openCaps,
      assurance,
    });

    expect(result).toHaveLength(1);
    expect(result[0].stock_quantity).toBe(5);
    expect(result[0].inventory_tracking_policy).toBe('serialized_strict');
  });

  it('leaves fresh lines unassured when insurance is disabled', () => {
    const result = applyStorefrontCartLineAdd({
      previousCart: [],
      product,
      productForCart: product,
      normalizedOptions: undefined,
      quantity: 1,
      caps: openCaps,
      assurance: { ...assurance, shippingInsuranceEnabled: false },
    });

    expect(result[0].hasAssurance).toBe(false);
  });

  it('leaves fresh lines unassured when the insurance setting is unknown', () => {
    const result = applyStorefrontCartLineAdd({
      previousCart: [],
      product,
      productForCart: product,
      normalizedOptions: undefined,
      quantity: 1,
      caps: openCaps,
      assurance: { ...assurance, shippingInsuranceEnabled: undefined },
    });

    expect(result[0].hasAssurance).toBe(false);
  });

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

it('serializes exact variant limits and refuses to silently reprice existing units', () => {
  const selected = { ...product, stock: 1, price: 300, image: 'yellow' };
  const input = {
    product: selected,
    productForCart: selected,
    normalizedOptions: { variantId: 'sku', verifiedVariant: true },
    quantity: 1,
    caps: openCaps,
    assurance,
  };
  const first = applyStorefrontCartLineAdd({ ...input, previousCart: [] });
  expect(first).toHaveLength(1);
  expect(applyStorefrontCartLineAdd({ ...input, previousCart: first })).toBe(
    first
  );
  for (const change of [{ price: 310 }, { image: 'replacement' }]) {
    expect(
      applyStorefrontCartLineAdd({
        ...input,
        productForCart: { ...selected, stock: 2, ...change },
        previousCart: first,
      })
    ).toBe(first);
  }
  expect(
    applyStorefrontCartLineAdd({
      ...input,
      previousCart: first,
      productForCart: { ...selected, manage_stock: false },
    })[0].quantity
  ).toBe(2);
});
