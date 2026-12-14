import { describe, expect, it } from 'vitest';
import {
  type RouteSelectionProductInput,
  resolveServerPdpRouteSelectionStatus,
  shouldRedirectVariantSelectionParams,
} from './critical-variant-selection';
import { hasExplicitPdpSelectionQueryParams } from './has-explicit-pdp-selection-query-params';

const sampleProduct: RouteSelectionProductInput = {
  variants: [
    {
      id: 'var-128',
      merchant_id: 'm1',
      product_id: 'p1',
      condition: 'new',
      stock_quantity: 5,
      attributes: { storage: '128GB', color: 'Obsidian' },
    },
    {
      id: 'var-256',
      merchant_id: 'm1',
      product_id: 'p1',
      condition: 'used',
      stock_quantity: 3,
      attributes: { storage: '256GB', color: 'Hazel' },
    },
  ],
  offers: [
    {
      id: 'offer-used-1',
      condition: 'used',
      price: 750000,
    },
  ],
};

describe('hasExplicitPdpSelectionQueryParams', () => {
  it('returns false when searchParams is omitted, empty, or contains only attribution params', () => {
    expect(hasExplicitPdpSelectionQueryParams(sampleProduct)).toBe(false);
    expect(hasExplicitPdpSelectionQueryParams(sampleProduct, {})).toBe(false);
    expect(
      hasExplicitPdpSelectionQueryParams(sampleProduct, {
        utm_source: 'google',
        gclid: 'abc-123',
        fbclid: 'xyz-789',
      })
    ).toBe(false);
  });

  it('returns true for explicit variant and offer identifier params', () => {
    expect(
      hasExplicitPdpSelectionQueryParams(sampleProduct, {
        variant_id: 'var-128',
      })
    ).toBe(true);
    expect(
      hasExplicitPdpSelectionQueryParams(sampleProduct, {
        variantId: 'var-256',
      })
    ).toBe(true);
    expect(
      hasExplicitPdpSelectionQueryParams(sampleProduct, {
        offer_id: 'offer-used-1',
      })
    ).toBe(true);
  });

  it('returns true for condition-only, attribute-only, and combined condition+attribute selection params', () => {
    expect(
      hasExplicitPdpSelectionQueryParams(sampleProduct, { condition: 'used' })
    ).toBe(true);
    expect(
      hasExplicitPdpSelectionQueryParams(sampleProduct, {
        condition: 'uk_used',
      })
    ).toBe(true);
    expect(
      hasExplicitPdpSelectionQueryParams(sampleProduct, {
        condition: 'banana',
        utm_source: 'google',
      })
    ).toBe(false);
    expect(
      hasExplicitPdpSelectionQueryParams(sampleProduct, { storage: '256GB' })
    ).toBe(true);
    expect(
      hasExplicitPdpSelectionQueryParams(sampleProduct, { colour: 'Hazel' })
    ).toBe(true);
    expect(
      hasExplicitPdpSelectionQueryParams(sampleProduct, {
        condition: 'used',
        storage: '256GB',
        color: 'Hazel',
      })
    ).toBe(true);
  });

  it('returns false for unmatched declared-axis values so invalid-selection redirect/missing-selection handling owns them', () => {
    for (const unmatched of [{ storage: '999TB' }, { colour: 'NeonPink' }]) {
      expect(hasExplicitPdpSelectionQueryParams(sampleProduct, unmatched)).toBe(
        false
      );
      expect(
        shouldRedirectVariantSelectionParams(sampleProduct, unmatched)
      ).toBe(true);
      expect(
        resolveServerPdpRouteSelectionStatus({
          product: sampleProduct,
          searchParams: unmatched,
        }).hasMissingRouteSelection
      ).toBe(true);
    }
  });
});
