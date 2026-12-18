import { describe, expect, it } from 'vitest';
import { isMerchantEdgeStorefrontEnabled } from './edge-storefront-enabled';

describe('isMerchantEdgeStorefrontEnabled', () => {
  it('detects edge_anonymous_cart both standalone and paired with shared_cart', () => {
    expect(
      isMerchantEdgeStorefrontEnabled({
        premium_features: ['edge_anonymous_cart'],
      })
    ).toBe(true);
    expect(
      isMerchantEdgeStorefrontEnabled({
        premium_features: ['shared_cart', 'edge_anonymous_cart'],
      })
    ).toBe(true);
    expect(
      isMerchantEdgeStorefrontEnabled({
        premium_features: ['shared_cart'],
      })
    ).toBe(false);
    expect(isMerchantEdgeStorefrontEnabled(null)).toBe(false);
  });
});
