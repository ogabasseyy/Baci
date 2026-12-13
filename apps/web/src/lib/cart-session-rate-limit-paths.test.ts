import { describe, expect, it } from 'vitest';
import { isShoppingSessionRequest } from './cart-session-rate-limit-paths';

describe('isShoppingSessionRequest', () => {
  it.each([
    ['GET', '/api/storefront/cart/realtime'],
    ['GET', '/api/storefront/cart/continuity'],
    ['POST', '/api/storefront/chatwoot/context/challenge'],
    ['POST', '/api/storefront/chatwoot/context/verify'],
    ['POST', '/api/storefront/chatwoot/context/authorize'],
    ['POST', '/api/storefront/chatwoot/products'],
    ['POST', '/api/storefront/chatwoot/cart/add'],
    ['POST', '/api/storefront/chatwoot/cart/quantity'],
    ['POST', '/api/storefront/chatwoot/checkout-turn'],
    ['POST', '/api/storefront/chatwoot/delivery-confirmation'],
  ])('allows only %s on the exact path %s', (method, path) => {
    expect(isShoppingSessionRequest(path, method)).toBe(true);
    for (const other of [
      'GET',
      'POST',
      'PUT',
      'DELETE',
      'PATCH',
      'OPTIONS',
      'HEAD',
    ]) {
      if (other !== method) {
        expect(isShoppingSessionRequest(path, other)).toBe(false);
      }
    }
    for (const suffix of ['/', '/extra', '-other']) {
      expect(isShoppingSessionRequest(path + suffix, method)).toBe(false);
    }
  });

  it.each([
    '/api/storefront/chatwoot/bank-verification',
    '/api/storefront/chatwoot/customer-link',
    '/api/storefront/chatwoot/context/delivery-options',
    '/api/storefront/chatwoot/context/other',
    '/api/storefront/chatwoot/cart/remove',
    '/api/storefront/cart/other',
    '/api/storefront/auth/send-code',
  ])('keeps %s outside the shopping session policy', (path) => {
    for (const method of ['GET', 'POST']) {
      expect(isShoppingSessionRequest(path, method)).toBe(false);
    }
  });
});
