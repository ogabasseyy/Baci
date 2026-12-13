export const CHECKOUT_RATE_LIMITS = {
  // Concurrent checkout tabs send analytics and refresh availability while
  // loading delivery options. Keep each operation at the existing 50/min
  // network ceiling so background traffic cannot crowd out courier quotes.
  // Provider limits still apply independently of these middleware counters.
  '/api/events': { maxRequests: 50, windowMs: 60_000 },
  '/api/payments/oxygen/storefront-availability': {
    maxRequests: 50,
    windowMs: 60_000,
  },
  '/api/payments/redvault/availability': { maxRequests: 50, windowMs: 60_000 },
  '/api/shipping/locations': { maxRequests: 50, windowMs: 60_000 },
  '/api/shipping/quotes': { maxRequests: 50, windowMs: 60_000 },
  // Ingress and the eligibility handler share the policy but use distinct
  // counters so each request consumes one unit per check.
  '/api/storefront/pay-on-delivery/eligibility': {
    maxRequests: 50,
    windowMs: 60_000,
  },
} as const;
