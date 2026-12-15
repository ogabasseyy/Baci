import { describe, expect, it } from 'vitest';
import type { McpDiscoveryIntent } from '../src/schemas/mcp-discovery-intent';
import { resolveSearchRowPurchasability } from './resolve-search-row-purchasability';
import type { hydrateSearchProductAvailability } from './search-product-availability';
import { selectStructuredDiscoveryOffer } from './select-structured-discovery-offer';

type Row = Awaited<
  ReturnType<typeof hydrateSearchProductAvailability>
>[number];

const intent = (
  alternative: McpDiscoveryIntent['alternatives'][number]
): McpDiscoveryIntent => ({ alternatives: [alternative] });

describe('selectStructuredDiscoveryOffer bare offer zero-allocation guard', () => {
  it('rejects a zero-allocated condition offer on an unmanaged simple product while preserving variant-paired zero-stock offers', () => {
    const unmanagedProduct = {
      id: 'phone-unmanaged',
      name: 'Phone',
      brand: 'Acme',
      category: 'Smartphones',
      condition: 'new',
      price: 500,
      compare_at_price: 600,
      has_variants: false,
      has_condition_offers: true,
      manage_stock: false,
      stock_quantity: 0,
      discovery_metadata: {
        product_type: 'smartphone',
        model: 'A1',
        attributes: { storage_gb: 128 },
      },
    };
    const offers = [
      { id: 'used-zero', condition: 'used', price: 320, stock_quantity: 0 },
      {
        id: 'used-duplicate-positive',
        condition: 'used',
        price: 340,
        stock_quantity: 4,
      },
    ];
    const hydrated = resolveSearchRowPurchasability({
      product: unmanagedProduct as never,
      baseCondition: 'new',
      condition: '',
      variants: [],
      offers,
    });

    const row = {
      product: unmanagedProduct,
      displayPrice: 500,
      displayCondition: 'new',
      displayCompareAtPrice: 600,
      stockSummary: { availability: 'in_stock', label: 'In stock' },
      availableVariants: hydrated.availableVariants,
      variantAttributeValues: [],
      availableOffers: hydrated.availableOffers,
      resolvableOffers: hydrated.resolvableOffers,
      basePurchasable: hydrated.basePurchasable,
    } as unknown as Row;

    // `resolvableOffers` keeps `used-zero` to claim the 'used' condition slot,
    // and selection must NOT pick `used-zero` (or `used-duplicate-positive`) over
    // the purchasable base option at 500.
    const selected = selectStructuredDiscoveryOffer(
      row,
      intent({ model: 'A1' })
    );
    expect(selected?.displayPrice).toBe(500);
    expect(selected?.selectedOption.kind).toBe('base');

    // When the shopper explicitly asks for a budget below the base price (<= 400),
    // the zero-allocated bare 'used' offer cannot satisfy the query.
    expect(
      selectStructuredDiscoveryOffer(row, intent({ model: 'A1' }), {
        max_price: 400,
      })
    ).toBeUndefined();
  });

  it('keeps an inherited (null-stock) bare condition offer selectable when basePurchasable is false only due to a condition filter', () => {
    const product = {
      id: 'phone-inherited-offer',
      name: 'Phone',
      brand: 'Acme',
      category: 'Smartphones',
      condition: 'new',
      price: 500,
      compare_at_price: 600,
      has_variants: false,
      has_condition_offers: true,
      manage_stock: false,
      stock_quantity: 5,
      discovery_metadata: {
        product_type: 'smartphone',
        model: 'A1',
        attributes: { storage_gb: 128 },
      },
    };
    const offers = [
      {
        id: 'used-inherited',
        condition: 'used',
        price: 360,
        stock_quantity: null,
      },
    ];
    const hydrated = resolveSearchRowPurchasability({
      product: product as never,
      baseCondition: 'new',
      condition: 'used',
      variants: [],
      offers,
    });
    expect(hydrated.basePurchasable).toBe(false);
    expect(hydrated.baseInventoryPurchasable).toBe(true);

    const row = {
      product,
      displayPrice: 360,
      displayCondition: 'used',
      displayCompareAtPrice: null,
      stockSummary: { inStock: true },
      availableVariants: hydrated.availableVariants,
      variantAttributeValues: [],
      availableOffers: hydrated.availableOffers,
      resolvableOffers: hydrated.resolvableOffers,
      baseInventoryPurchasable: hydrated.baseInventoryPurchasable,
      basePurchasable: hydrated.basePurchasable,
    } as unknown as Row;

    const selected = selectStructuredDiscoveryOffer(
      row,
      intent({ model: 'A1' })
    );
    expect(selected?.selectedOption).toMatchObject({
      kind: 'offer',
      option_id: 'used-inherited',
      condition: 'used',
      price: 360,
    });
    expect(selected?.stockSummary).toMatchObject({ inStock: true });

    const depletedManagedProduct = {
      ...product,
      manage_stock: true,
      stock_quantity: 0,
    };
    const depletedHydrated = resolveSearchRowPurchasability({
      product: depletedManagedProduct as never,
      baseCondition: 'new',
      condition: 'used',
      variants: [],
      offers,
    });
    expect(
      selectStructuredDiscoveryOffer(
        {
          ...row,
          product: depletedManagedProduct,
          availableOffers: depletedHydrated.availableOffers,
          resolvableOffers: depletedHydrated.resolvableOffers,
          baseInventoryPurchasable: depletedHydrated.baseInventoryPurchasable,
          basePurchasable: depletedHydrated.basePurchasable,
        } as unknown as Row,
        intent({ model: 'A1' })
      )
    ).toBeUndefined();
  });
});
