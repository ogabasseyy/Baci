import { describe, expect, it } from 'vitest';
import { jumiaRetainedVendorUrl } from './jumia-retained-vendor-url';

const origin = 'https://vendor-api-staging.jumia.com';
const connection = {
  integrationId: 'int',
  merchantId: 'merchant',
  shopId: 'shop',
  countryCode: 'NG',
  marketplaceKey: 'jumia-ng',
  environment: 'staging' as const,
};
describe('retained wire URL', () => {
  it('preserves repeated shipment item selectors on the exact provider origin', () => {
    expect(
      jumiaRetainedVendorUrl(
        origin,
        connection,
        'GET',
        '/orders/shipment-providers?orderItemId=a&orderItemId=b'
      )
    ).toBe(
      'https://vendor-api-staging.jumia.com/orders/shipment-providers?orderItemId=a&orderItemId=b'
    );
  });
  it.each([
    '//other.invalid/shops',
    '/feeds/one/../a',
    '/feeds/a%2Fother',
    '/orders?shopId=other',
    '/orders?country=GH',
    '/orders/items?orderId=a&orderId=b',
  ])('rejects changed target or connection scope %s', (path) => {
    expect(() =>
      jumiaRetainedVendorUrl(origin, connection, 'GET', path)
    ).toThrow();
  });
});
