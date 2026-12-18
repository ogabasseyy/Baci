import { describe, expect, it } from 'vitest';
import { parseReviewsGetParams } from './parse-reviews-get-params';

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';

describe('parseReviewsGetParams', () => {
  it('rejects public GET requests without a valid productId', () => {
    expect(parseReviewsGetParams(new URLSearchParams())).toEqual({
      ok: false,
      error: 'Valid productId is required',
      status: 400,
    });

    expect(
      parseReviewsGetParams(new URLSearchParams({ product_id: 'not-a-uuid' }))
    ).toEqual({
      ok: false,
      error: 'Valid productId is required',
      status: 400,
    });
  });

  it('rejects customerEmail filtering on public GET requests', () => {
    expect(
      parseReviewsGetParams(
        new URLSearchParams({
          productId: PRODUCT_ID,
          customerEmail: 'victim@example.com',
        })
      )
    ).toEqual({
      ok: false,
      error: 'Filtering by customerEmail is not allowed on public requests',
      status: 400,
    });
  });

  it('accepts snake_case product_id, sort, and explicit offset pagination', () => {
    expect(
      parseReviewsGetParams(
        new URLSearchParams({
          product_id: PRODUCT_ID,
          sort: 'helpful',
          limit: '10',
          offset: '20',
        })
      )
    ).toEqual({
      ok: true,
      params: {
        isDashboardRequest: false,
        productId: PRODUCT_ID,
        merchantId: null,
        status: null,
        customerEmail: null,
        sort: 'helpful',
        page: 3,
        limit: 10,
        offset: 20,
      },
    });
  });

  it('allows merchantId + customerEmail on authenticated dashboard params', () => {
    const result = parseReviewsGetParams(
      new URLSearchParams({
        merchantId: MERCHANT_ID,
        customerEmail: 'Buyer@Example.com',
      })
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.params.isDashboardRequest).toBe(true);
      expect(result.params.customerEmail).toBe('buyer@example.com');
    }
  });
});
