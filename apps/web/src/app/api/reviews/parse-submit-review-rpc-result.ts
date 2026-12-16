export type SubmitReviewRpcOutcome =
  | {
      code: 'created';
      merchantId: string;
      productName: string;
      review: Record<string, unknown>;
    }
  | {
      code:
        | 'duplicate_review'
        | 'invalid_input'
        | 'invalid_review_proof'
        | 'merchant_mismatch'
        | 'product_not_found'
        | 'unknown_error';
      error: string;
    };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseSubmitReviewRpcResult(
  data: unknown
): SubmitReviewRpcOutcome {
  if (!isPlainRecord(data) || typeof data.code !== 'string') {
    return { code: 'unknown_error', error: 'Failed to submit review' };
  }

  if (
    data.code === 'created' &&
    typeof data.merchant_id === 'string' &&
    isPlainRecord(data.review)
  ) {
    return {
      code: 'created',
      merchantId: data.merchant_id,
      productName:
        typeof data.product_name === 'string' && data.product_name.trim()
          ? data.product_name
          : 'Product',
      review: data.review,
    };
  }

  if (
    data.code === 'duplicate_review' ||
    data.code === 'invalid_input' ||
    data.code === 'invalid_review_proof' ||
    data.code === 'merchant_mismatch' ||
    data.code === 'product_not_found'
  ) {
    return {
      code: data.code,
      error:
        typeof data.error === 'string' ? data.error : 'Failed to submit review',
    };
  }

  return { code: 'unknown_error', error: 'Failed to submit review' };
}
