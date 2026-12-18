import { expect, it } from 'vitest';
import { isCartOrCheckoutPath as protectedPath } from './is-cart-or-checkout-path';

it.each([
  '/cart',
  '/checkout',
  '/shop/cart/',
  '/shop/checkout/guest',
])('keeps the current checkout intact on %s', (path) => {
  expect(protectedPath(path, 'shop')).toBe(true);
});
it.each([
  null,
  '/',
  '/another/cart',
  '/shop/checkout-info',
])('does not defer a tenant change for %s', (path) => {
  expect(protectedPath(path, 'shop')).toBe(false);
});
