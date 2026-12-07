import { describe, expect, it } from 'vitest';
import {
  buildRouteRateLimitHeaders,
  buildStandardRateLimitHeaders,
} from './rate-limit-headers';

describe('rate-limit-headers', () => {
  it('emits IETF RateLimit-* headers with clamped non-negative values', () => {
    expect(
      buildStandardRateLimitHeaders({
        limit: 120,
        remaining: -5,
        resetSeconds: 0,
      })
    ).toEqual({
      'RateLimit-Limit': '120',
      'RateLimit-Remaining': '0',
      'RateLimit-Reset': '0',
    });
  });

  it('derives static IETF rate-limit policy headers without fabricating remaining or reset counts', () => {
    const headers = buildRouteRateLimitHeaders('/api/storefront/acme/products');

    expect(Number(headers['RateLimit-Limit'])).toBeGreaterThan(0);
    expect(headers['RateLimit-Policy']).toMatch(/^\d+;w=\d+$/);
    expect(headers['RateLimit-Remaining']).toBeUndefined();
    expect(headers['RateLimit-Reset']).toBeUndefined();
  });
});
