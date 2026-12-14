import { describe, expect, it } from 'vitest';
import { resolveSearchRowPurchasability } from './resolve-search-row-purchasability';

describe('resolveSearchRowPurchasability', () => {
  it('marks simple continue and serialized_then_unlimited products purchasable at 0 shelf stock', () => {
    const continueRow = resolveSearchRowPurchasability({
      product: {
        id: 'continue-phone',
        price: 420_000,
        manage_stock: true,
        stock_quantity: 0,
        inventory_tracking_policy: 'continue',
        has_variants: false,
      },
      baseCondition: 'new',
      condition: '',
      variants: [],
      offers: [],
    });

    expect(continueRow.basePurchasable).toBe(true);
    expect(continueRow.pricedOptions).toEqual([
      { price: 420_000, condition: 'new' },
    ]);
  });

  it('excludes finite 0-stock condition offers from availableOffers and pricedOptions while retaining resolvableOffers for PDP first-row dedupe', () => {
    const unmanagedWithDepletedOffer = resolveSearchRowPurchasability({
      product: {
        id: 'unmanaged-phone',
        price: 500_000,
        manage_stock: false,
        stock_quantity: 0,
        has_variants: false,
        has_condition_offers: true,
      },
      baseCondition: 'new',
      condition: '',
      variants: [],
      offers: [
        {
          id: 'offer-used-0',
          condition: 'used',
          price: 350_000,
          stock_quantity: 0,
        },
      ],
    });

    expect(unmanagedWithDepletedOffer.basePurchasable).toBe(true);
    expect(unmanagedWithDepletedOffer.pricedOptions).toEqual([
      { price: 500_000, condition: 'new' },
    ]);
    expect(unmanagedWithDepletedOffer.availableOffers).toEqual([]);
    expect(unmanagedWithDepletedOffer.resolvableOffers).toHaveLength(1);
  });
});
