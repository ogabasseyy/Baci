import { describe, expect, it } from 'vitest';
import { applySearchSerializedAnchorSummaries } from './apply-search-serialized-anchor-summary';
import { getMcpProductStockSummary } from './product-stock-summary';

describe('applySearchSerializedAnchorSummaries', () => {
  it('propagates anchor serialized_strict override over stored serialized_then_unlimited parent policy', () => {
    const [projected] = applySearchSerializedAnchorSummaries(
      [
        {
          id: 'prod-1',
          status: 'active',
          has_variants: false,
          manage_stock: true,
          stock_quantity: 0,
          inventory_tracking_policy: 'serialized_then_unlimited',
        },
      ],
      new Map([
        [
          'prod-1',
          {
            productId: 'prod-1',
            variantId: null,
            publicAvailableUnits: 0,
            inventoryTrackingPolicy: 'serialized_strict',
          },
        ],
      ]),
      new Set()
    );

    expect(projected).toMatchObject({
      effective_policy: 'serialized_strict',
      available_units: 0,
      stock_quantity: 0,
      manage_stock: true,
    });
    expect(getMcpProductStockSummary(projected)).toEqual({
      confidence: 'none',
      inStock: false,
      level: 'Out of Stock',
    });
  });

  it('infers explicit anchor off override only when status is explicitly active and published merchant provenance is verified', () => {
    const [anchorlessProjected] = applySearchSerializedAnchorSummaries(
      [
        {
          id: 'prod-anchorless',
          status: 'active',
          has_variants: false,
          manage_stock: true,
          stock_quantity: 0,
          inventory_tracking_policy: 'serialized_then_unlimited',
        },
      ],
      new Map([
        [
          'prod-anchorless',
          {
            productId: 'prod-anchorless',
            variantId: null,
            publicAvailableUnits: 0,
            inventoryTrackingPolicy: 'serialized_then_unlimited',
          },
        ],
      ]),
      new Set(),
      { verifiedPublishedMerchant: true }
    );
    expect(anchorlessProjected?.effective_policy).toBe(
      'serialized_then_unlimited'
    );
    expect(getMcpProductStockSummary(anchorlessProjected)).toEqual({
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    });

    const [anchorOffProjected, omittedStatusProjected, draftProjected] =
      applySearchSerializedAnchorSummaries(
        [
          {
            id: 'prod-anchor-off',
            status: 'active',
            has_variants: false,
            manage_stock: true,
            stock_quantity: 0,
            inventory_tracking_policy: 'serialized_then_unlimited',
          },
          {
            id: 'prod-omitted-status',
            has_variants: false,
            manage_stock: true,
            stock_quantity: 0,
            inventory_tracking_policy: 'serialized_then_unlimited',
          },
          {
            id: 'prod-draft',
            status: 'draft',
            has_variants: false,
            manage_stock: true,
            stock_quantity: 0,
            inventory_tracking_policy: 'serialized_then_unlimited',
          },
        ],
        new Map(),
        new Set(),
        { verifiedPublishedMerchant: true }
      );

    expect(anchorOffProjected?.effective_policy).toBe('off');
    expect(getMcpProductStockSummary(anchorOffProjected)).toEqual({
      confidence: 'none',
      inStock: false,
      level: 'Out of Stock',
    });
    expect(omittedStatusProjected?.effective_policy).toBeUndefined();
    expect(getMcpProductStockSummary(omittedStatusProjected)).toEqual({
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    });
    expect(draftProjected?.effective_policy).toBeUndefined();

    const [unverifiedMerchantProjected] = applySearchSerializedAnchorSummaries(
      [
        {
          id: 'prod-unverified-merchant',
          status: 'active',
          has_variants: false,
          manage_stock: true,
          stock_quantity: 0,
          inventory_tracking_policy: 'serialized_then_unlimited',
        },
      ],
      new Map(),
      new Set()
    );
    expect(unverifiedMerchantProjected?.effective_policy).toBeUndefined();
    expect(getMcpProductStockSummary(unverifiedMerchantProjected)).toEqual({
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    });

    const [browseProvenanceProjected, browseNonActiveRejected] =
      applySearchSerializedAnchorSummaries(
        [
          {
            id: 'prod-browse-omitted-status',
            has_variants: false,
            manage_stock: true,
            stock_quantity: 0,
            inventory_tracking_policy: 'serialized_then_unlimited',
          },
          {
            id: 'prod-browse-explicit-draft',
            status: 'draft',
            has_variants: false,
            manage_stock: true,
            stock_quantity: 0,
            inventory_tracking_policy: 'serialized_then_unlimited',
          },
        ],
        new Map(),
        new Set(),
        {
          browseActivePublishedIds: new Set([
            'prod-browse-omitted-status',
            'prod-browse-explicit-draft',
          ]),
          verifiedPublishedMerchant: true,
        }
      );

    expect(browseProvenanceProjected?.status).toBeUndefined();
    expect(browseProvenanceProjected?.effective_policy).toBe('off');
    expect(browseNonActiveRejected?.effective_policy).toBeUndefined();
  });
});
