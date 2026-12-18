import { describe, expect, it } from 'vitest';
import { deriveOrderReviewToken } from './derive-order-review-token';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';

describe('deriveOrderReviewToken', () => {
  it('derives a deterministic 64-char hex HMAC token scoped to orderId and trackingToken', () => {
    const token = deriveOrderReviewToken(
      ORDER_ID.toUpperCase(),
      '  secret-tracking-token-123  '
    );
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(token).toBe(
      deriveOrderReviewToken(ORDER_ID, 'secret-tracking-token-123')
    );
    expect(token).not.toBe(
      deriveOrderReviewToken(ORDER_ID, 'different-tracking-token')
    );
  });

  it('returns undefined when orderId or trackingToken is missing or invalid', () => {
    expect(deriveOrderReviewToken('not-a-uuid', 'secret')).toBeUndefined();
    expect(deriveOrderReviewToken(ORDER_ID, '   ')).toBeUndefined();
    expect(deriveOrderReviewToken(ORDER_ID, null)).toBeUndefined();
  });
});
