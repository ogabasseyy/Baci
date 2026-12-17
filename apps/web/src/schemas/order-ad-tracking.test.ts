import { describe, expect, it } from 'vitest';
import { orderCreateSchema } from './orders';
import { validOrder } from './orders.test-support';

describe('orderCreateSchema ad_tracking.posthog_distinct_id', () => {
  it('accepts and trims valid non-PII posthog_distinct_id values', () => {
    const result = orderCreateSchema.safeParse({
      ...validOrder,
      ad_tracking: {
        analyticsConsent: true,
        posthog_distinct_id: '  019c1e5b-7c45-7000-8000-abcdef123456  ',
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.ad_tracking?.posthog_distinct_id).toBe(
        '019c1e5b-7c45-7000-8000-abcdef123456'
      );
    }
  });

  it.each([
    'ada@example.com',
    'user+tag@domain.co',
    'has spaces',
    'bad/slash',
    '',
    'x'.repeat(129),
  ])('rejects invalid or PII posthog_distinct_id: %s', (badId) => {
    const result = orderCreateSchema.safeParse({
      ...validOrder,
      ad_tracking: { posthog_distinct_id: badId },
    });

    expect(result.success).toBe(false);
  });
});
