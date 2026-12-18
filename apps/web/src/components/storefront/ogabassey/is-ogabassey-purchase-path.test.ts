import { expect, it } from 'vitest';
import { isOgabasseyPurchasePath } from './is-ogabassey-purchase-path';

it.each(['/cart', '/ogabassey/cart/', '/ogabassey.com/checkout', '/checkout/bnpl'])(
  'recognizes the purchase route %s',
  (path) => expect(isOgabasseyPurchasePath(path)).toBe(true)
);
it.each([null, '/', '/shop/cart', '/ogabassey/checkout-info', '/products/cart'])(
  'does not suppress browsing on %s',
  (path) => expect(isOgabasseyPurchasePath(path)).toBe(false)
);
