import { describe, expect, it } from 'vitest';
import { isAllowedEdgeCartOriginShape } from './edge-cart-origin';

describe('isAllowedEdgeCartOriginShape', () => {
  it.each([
    ['https://ogabassey.mybaci.store', '/api/storefront/cart/bootstrap', true],
    ['https://ogabassey.mybaci.store', '/api/storefront/cart', true],
    ['https://ogabassey.mybaci.store', '/api/storefront/cart/commands', true],
    ['https://ogabassey.mybaci.store', '/api/storefront/cart/handoff', true],
    [
      'https://p-11111111111141118111111111111111-build1.baci-preview.com',
      '/api/storefront/cart/bootstrap',
      true,
    ],
  ])('admits isolated edge cart origin %s on %s -> %s', (origin, pathname, expected) => {
    expect(isAllowedEdgeCartOriginShape(origin, pathname)).toBe(expected);
  });

  it.each([
    ['https://ogabassey.mybaci.store', '/api/orders'],
    ['https://ogabassey.mybaci.store', '/api/storefront/cart/handoff/redeem'],
    ['https://ogabassey.mybaci.store', '/api/storefront/cart/account'],
    ['https://ogabassey.mybaci.store', '/api/storefront/cart/checkout'],
    ['http://ogabassey.mybaci.store', '/api/storefront/cart/bootstrap'],
    ['https://ogabassey.mybaci.store:8443', '/api/storefront/cart/bootstrap'],
    ['https://api.mybaci.store', '/api/storefront/cart/bootstrap'],
    ['https://www.baci-preview.com', '/api/storefront/cart/bootstrap'],
    ['https://nested.ogabassey.mybaci.store', '/api/storefront/cart/bootstrap'],
    ['null', '/api/storefront/cart/bootstrap'],
  ])('rejects disallowed origin/path combination %s on %s', (origin, pathname) => {
    expect(isAllowedEdgeCartOriginShape(origin, pathname)).toBe(false);
  });
});
