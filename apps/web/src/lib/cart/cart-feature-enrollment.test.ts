import { describe, expect, it } from 'vitest';
import {
  hasRequiredCartEnrollment,
  isMerchantEdgeStorefrontEnabled,
} from './cart-feature-enrollment';

describe('hasRequiredCartEnrollment', () => {
  it('accepts either shared_cart or edge_anonymous_cart for single-browser anonymous cart', () => {
    expect(
      hasRequiredCartEnrollment({ premium_features: ['edge_anonymous_cart'] })
    ).toBe(true);
    expect(
      hasRequiredCartEnrollment({ premium_features: ['shared_cart'] })
    ).toBe(true);
    expect(hasRequiredCartEnrollment({ premium_features: [] })).toBe(false);
    expect(hasRequiredCartEnrollment(null)).toBe(false);
  });

  it('never unlocks paid shared_cart, account linking, or realtime from edge_anonymous_cart alone', () => {
    const edgeOnly = {
      premium_features: [
        'edge_anonymous_cart',
        'shared_cart_accounts',
        'shared_cart_realtime',
      ],
    };
    expect(hasRequiredCartEnrollment(edgeOnly, 'shared_cart')).toBe(false);
    expect(hasRequiredCartEnrollment(edgeOnly, 'shared_cart_accounts')).toBe(
      false
    );
    expect(hasRequiredCartEnrollment(edgeOnly, 'shared_cart_realtime')).toBe(
      false
    );
  });

  it('unlocks account linking and realtime only when paired with shared_cart', () => {
    expect(
      hasRequiredCartEnrollment(
        { premium_features: ['shared_cart', 'shared_cart_accounts'] },
        'shared_cart_accounts'
      )
    ).toBe(true);
    expect(
      hasRequiredCartEnrollment(
        { premium_features: ['shared_cart', 'shared_cart_realtime'] },
        'shared_cart_realtime'
      )
    ).toBe(true);
  });
});

describe('isMerchantEdgeStorefrontEnabled', () => {
  it('detects edge_anonymous_cart or custom_storefront_edge_enabled', () => {
    expect(
      isMerchantEdgeStorefrontEnabled({
        premium_features: ['edge_anonymous_cart'],
      })
    ).toBe(true);
    expect(
      isMerchantEdgeStorefrontEnabled({
        premium_features: ['shared_cart'],
        feature_settings: { custom_storefront_edge_enabled: true },
      })
    ).toBe(true);
    expect(
      isMerchantEdgeStorefrontEnabled({
        premium_features: ['shared_cart'],
        feature_settings: { custom_storefront_edge_enabled: false },
      })
    ).toBe(false);
    expect(isMerchantEdgeStorefrontEnabled(null)).toBe(false);
  });
});
