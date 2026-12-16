import { describe, expect, it } from 'vitest';
import { parseSubmitReviewRpcResult } from './parse-submit-review-rpc-result';

const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';

describe('parseSubmitReviewRpcResult', () => {
  it('parses created and error RPC outcomes accurately', () => {
    expect(
      parseSubmitReviewRpcResult({
        code: 'created',
        merchant_id: MERCHANT_ID,
        product_name: 'iPhone 13',
        review: { id: 'rev-1', status: 'pending' },
      })
    ).toEqual({
      code: 'created',
      merchantId: MERCHANT_ID,
      productName: 'iPhone 13',
      review: { id: 'rev-1', status: 'pending' },
    });

    expect(
      parseSubmitReviewRpcResult({
        code: 'duplicate_review',
        error: 'You have already reviewed this product',
      })
    ).toEqual({
      code: 'duplicate_review',
      error: 'You have already reviewed this product',
    });

    expect(
      parseSubmitReviewRpcResult({
        code: 'invalid_review_proof',
        error: 'Invalid review verification link',
      })
    ).toEqual({
      code: 'invalid_review_proof',
      error: 'Invalid review verification link',
    });

    expect(parseSubmitReviewRpcResult(null)).toEqual({
      code: 'unknown_error',
      error: 'Failed to submit review',
    });
  });
});
