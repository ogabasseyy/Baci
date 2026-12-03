import { describe, expect, it } from 'vitest';
import { isConversionRoutePathname } from './is-conversion-route-pathname';

describe('isConversionRoutePathname', () => {
  it.each([
    '/checkout',
    '/checkout/',
    '/checkout/success',
    '/checkout/bnpl',
    '/checkout/crypto',
    '/checkout?orderId=123',
    '/order-success',
    '/order-success?orderId=123',
    '/account/checkout-return',
    '/payments/oxygen/11111111-1111-4111-8111-111111111111',
    '/ogabassey/checkout',
    '/ogabassey/checkout/success',
    '/ogabassey/order-success',
    '/ogabassey/account/checkout-return',
  ])('returns true for conversion path %s', (pathname) => {
    expect(isConversionRoutePathname(pathname)).toBe(true);
  });

  it.each([
    null,
    undefined,
    '',
    '/',
    '/ogabassey',
    '/blog/best-phones-2026',
    '/blog/checkout',
    '/ogabassey/blog/iphone-17-review',
    '/ogabassey/blog/checkout',
    '/products/checkout',
    '/product/order-success',
    '/smartphones/iphone-16',
    '/cart',
  ])('returns false for non-conversion path %s', (pathname) => {
    expect(isConversionRoutePathname(pathname)).toBe(false);
  });
});
