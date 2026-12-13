import { describe, expect, it } from 'vitest';
import { getRateLimitConfig } from './rate-limit-routes';

describe('rate-limit route matching', () => {
  it.each([
    '/api/events',
    '/api/payments/oxygen/storefront-availability',
    '/api/payments/redvault/availability',
    '/api/shipping/locations',
    '/api/shipping/quotes',
    '/api/storefront/pay-on-delivery/eligibility',
  ])('isolates %s without increasing its effective network limit', (path) => {
    expect(getRateLimitConfig(path)).toEqual({
      pattern: path,
      config: { maxRequests: 50, windowMs: 60_000 },
    });
    expect(getRateLimitConfig(`${path}-other`).pattern).not.toBe(path);
  });

  it('preserves the original limits on adjacent operations', () => {
    for (const path of [
      '/api/shipping/book',
      '/api/shipping/cancel',
      '/api/payments/oxygen/other',
    ]) {
      expect(getRateLimitConfig(path)).toEqual({
        pattern: 'default',
        config: { maxRequests: 50, windowMs: 60_000 },
      });
    }
    expect(getRateLimitConfig('/api/storefront/auth/session').pattern).toBe(
      '/api/storefront'
    );
  });

  it('isolates submission writes from autocomplete and search reads', () => {
    expect(getRateLimitConfig('/api/search/submissions')).toMatchObject({
      pattern: '/api/search/submissions',
      config: { maxRequests: 20, windowMs: 60_000 },
    });
    expect(getRateLimitConfig('/api/search/autocomplete').pattern).toBe(
      'default'
    );
  });
  it('uses the polling bucket only for an exact quiz result route', () => {
    expect(
      getRateLimitConfig('/api/quiz/attempts/attempt-1/result')
    ).toMatchObject({
      pattern: '/api/quiz/attempts/:attemptId/result',
      config: { maxRequests: 120, windowMs: 60_000 },
    });
    expect(
      getRateLimitConfig('/api/quiz/attempts/attempt-1/result/details').config
        .maxRequests
    ).toBe(50);
  });

  it('gives quiz answers, recovery, events and attestation their own buckets', () => {
    expect(getRateLimitConfig('/api/quiz/attempts/attempt-1/answers')).toEqual({
      config: { maxRequests: 120, windowMs: 60_000 },
      pattern: '/api/quiz/attempts/:attemptId/answers',
    });
    expect(getRateLimitConfig('/api/quiz/attempts/active')).toEqual({
      config: { maxRequests: 60, windowMs: 60_000 },
      pattern: '/api/quiz/attempts/active',
    });
    expect(getRateLimitConfig('/api/quiz/events').pattern).toBe(
      '/api/quiz/events'
    );
    expect(getRateLimitConfig('/api/quiz/attestation/challenge').pattern).toBe(
      '/api/quiz/attestation'
    );
    // The answers pattern is exact: a deeper path is not an answer write.
    expect(
      getRateLimitConfig('/api/quiz/attempts/attempt-1/answers/extra').pattern
    ).toBe('default');
  });

  it('leaves room for shoppers who share a carrier address to sign in', () => {
    expect(
      getRateLimitConfig('/api/storefront/auth/send-code').config.maxRequests
    ).toBe(20);
    expect(
      getRateLimitConfig('/api/storefront/auth/verify-code').config.maxRequests
    ).toBe(30);
  });

  it('uses the most specific static prefix when no dynamic route matches', () => {
    expect(getRateLimitConfig('/api/storefront/auth/verify-code').pattern).toBe(
      '/api/storefront/auth/verify-code'
    );
    expect(
      getRateLimitConfig('/api/storefront/products').config.maxRequests
    ).toBe(100);
  });

  it('caps the expensive search-assist AI call below the default bucket', () => {
    expect(getRateLimitConfig('/api/search/assist')).toMatchObject({
      pattern: '/api/search/assist',
      config: { maxRequests: 5, windowMs: 60_000 },
    });
  });

  it('caps the anonymous swap device check and fails closed without Redis', () => {
    expect(getRateLimitConfig('/api/ai/grade-device')).toMatchObject({
      pattern: '/api/ai/grade-device',
      config: {
        maxRequests: 5,
        windowMs: 60_000,
        failClosedWithoutRedis: true,
      },
    });
  });

  it('bounds product-request intake per IP below the merchant DB budget', () => {
    expect(
      getRateLimitConfig('/api/storefront/product-requests')
    ).toMatchObject({
      pattern: '/api/storefront/product-requests',
      config: { maxRequests: 10, windowMs: 3_600_000 },
    });
  });

  it('bounds anonymous cart bootstraps below the storefront bucket', () => {
    expect(getRateLimitConfig('/api/storefront/cart/bootstrap')).toMatchObject({
      pattern: '/api/storefront/cart/bootstrap',
      config: { maxRequests: 20, windowMs: 60_000 },
    });
    expect(getRateLimitConfig('/api/storefront/cart').config.maxRequests).toBe(
      100
    );
    expect(
      getRateLimitConfig('/api/storefront/cart/commands').config.maxRequests
    ).toBe(100);
    expect(getRateLimitConfig('/api/storefront/cart/preflight')).toMatchObject({
      pattern: '/api/storefront/cart/preflight',
      config: { maxRequests: 3_000, windowMs: 60_000 },
    });
    expect(getRateLimitConfig('/api/csrf')).toMatchObject({
      pattern: '/api/csrf',
      config: { maxRequests: 120, windowMs: 60_000 },
    });
  });

  it('bounds handoff issue, redeem and preview below the storefront bucket', () => {
    for (const path of [
      '/api/storefront/cart/handoff',
      '/api/storefront/cart/handoff/redeem',
    ]) {
      expect(getRateLimitConfig(path)).toMatchObject({
        config: { maxRequests: 20, windowMs: 60_000 },
        pattern: '/api/storefront/cart/handoff',
      });
    }
  });

  it('gives Chatwoot delivery estimates a tighter public IP budget', () => {
    expect(
      getRateLimitConfig('/api/storefront/chatwoot/context/delivery-options')
    ).toMatchObject({
      pattern: '/api/storefront/chatwoot/context/delivery-options',
      config: { maxRequests: 30, windowMs: 60_000 },
    });
  });

  it('bounds unauthenticated legacy bridge traffic per token bucket', () => {
    expect(getRateLimitConfig('/api/storefront/cart/legacy')).toMatchObject({
      pattern: '/api/storefront/cart/legacy',
      config: { maxRequests: 600, windowMs: 60_000 },
    });
  });

  it('gives GIG status webhooks their own per-IP bucket', () => {
    expect(getRateLimitConfig('/api/webhooks/gigl')).toMatchObject({
      pattern: '/api/webhooks/gigl',
      config: { maxRequests: 60, windowMs: 60_000 },
    });
    expect(getRateLimitConfig('/api/webhooks/mycover').pattern).toBe('default');
  });

  it('isolates autocomplete and place details in the Places bucket', () => {
    expect(getRateLimitConfig('/api/places').config.maxRequests).toBe(60);
    expect(getRateLimitConfig('/api/places/autocomplete')).toMatchObject({
      pattern: '/api/places',
      config: { maxRequests: 60, windowMs: 60_000 },
    });
    expect(getRateLimitConfig('/api/places/details')).toMatchObject({
      pattern: '/api/places/details',
      config: { maxRequests: 60, windowMs: 60_000 },
    });
    expect(getRateLimitConfig('/api/places-other').config.maxRequests).toBe(50);
  });

  it('puts the wallet PIN routes in their own fail-closed bucket', () => {
    for (const leaf of ['set', 'change', 'reset'])
      expect(
        getRateLimitConfig(`/api/storefront/customer/wallet-pin/${leaf}`)
      ).toMatchObject({
        pattern: '/api/storefront/customer/wallet-pin',
        config: {
          maxRequests: 10,
          windowMs: 60_000,
          failClosedWithoutRedis: true,
        },
      });
    // Status polling must not spend the hashing budget of the mutations.
    expect(
      getRateLimitConfig('/api/storefront/customer/wallet-pin/status')
    ).toMatchObject({
      pattern: '/api/storefront/customer/wallet-pin/status',
      config: { maxRequests: 60, failClosedWithoutRedis: true },
    });
    expect(
      getRateLimitConfig('/api/storefront/customer/wallet').pattern
    ).not.toBe('/api/storefront/customer/wallet-pin');
  });
});

it('keeps anonymous experience reads in their own public bucket', () => {
  expect(
    getRateLimitConfig('/api/storefront/experience/catalog')
  ).toMatchObject({
    pattern: '/api/storefront/experience',
    config: { maxRequests: 240, windowMs: 60000 },
  });
});

it('gives public Streamable HTTP MCP traffic its own 60/min bucket', () => {
  expect(getRateLimitConfig('/api/mcp')).toMatchObject({
    pattern: '/api/mcp',
    config: { maxRequests: 60, windowMs: 60_000 },
  });
});
