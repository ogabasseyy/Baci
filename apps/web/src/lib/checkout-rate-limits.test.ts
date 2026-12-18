import { describe, expect, it } from 'vitest';
import { CHECKOUT_RATE_LIMITS } from './checkout-rate-limits';
import { getRateLimitConfig } from './rate-limit-routes';

describe('checkout network limits', () => {
  it.each([
    '/api/events',
    '/api/payments/oxygen/storefront-availability',
    '/api/payments/redvault/availability',
    '/api/shipping/locations',
    '/api/shipping/quotes',
    '/api/storefront/pay-on-delivery/eligibility',
  ])('isolates %s without increasing its effective network limit', (path) => {
    expect(Object.hasOwn(CHECKOUT_RATE_LIMITS, path)).toBe(true);
    expect(getRateLimitConfig(path)).toEqual({
      pattern: path,
      config: { maxRequests: 50, windowMs: 60_000 },
    });
    expect(getRateLimitConfig(`${path}-other`).pattern).not.toBe(path);
  });

  it('keeps the fallback group bounded to the six fixed operations', () => {
    expect(Object.keys(CHECKOUT_RATE_LIMITS)).toHaveLength(6);
  });
});
