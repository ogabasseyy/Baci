import { describe, expect, it } from 'vitest';
import { reviewSubmissionSchema } from '@/schemas/reviews';

const PRODUCT_ID = '123e4567-e89b-12d3-a456-426614174000';
const MERCHANT_ID = '123e4567-e89b-12d3-a456-426614174001';
const ORDER_ID = '123e4567-e89b-12d3-a456-426614174002';

describe('Review Submission Schema', () => {
  it('should sanitize camelCase input fields', () => {
    const maliciousInput = {
      productId: PRODUCT_ID,
      merchantId: MERCHANT_ID,
      customerEmail: 'TEST@Example.com ',
      rating: 5,
      title: '<img src=x onerror=alert(1)>Good product',
      body: '<img src=x onerror=alert(1)>Really good!',
      customerName: 'John <script> Doe',
    };

    const result = reviewSubmissionSchema.safeParse(maliciousInput);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.customerEmail).toBe('test@example.com');
      expect(result.data.title).toBe('Good product');
      expect(result.data.body).toBe('Really good!');
      expect(result.data.customerName).toBe('John  Doe');
    }
  });

  it('should normalize snake_case ReviewForm payloads without merchantId', () => {
    const snakeCaseInput = {
      product_id: PRODUCT_ID,
      order_id: ORDER_ID,
      customer_email: 'Buyer@Example.com',
      customer_name: 'Ada Lovelace',
      rating: 5,
      title: 'Verified phone',
      body: 'Arrived sealed and authentic.',
    };

    const result = reviewSubmissionSchema.safeParse(snakeCaseInput);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        productId: PRODUCT_ID,
        merchantId: undefined,
        orderId: ORDER_ID,
        reviewToken: undefined,
        customerEmail: 'buyer@example.com',
        customerName: 'Ada Lovelace',
        rating: 5,
        title: 'Verified phone',
        body: 'Arrived sealed and authentic.',
      });
    }
  });

  it('should accept valid 64-hex reviewToken and reject malformed tokens', () => {
    const validToken = 'A'.repeat(64);
    const ok = reviewSubmissionSchema.safeParse({
      productId: PRODUCT_ID,
      orderId: ORDER_ID,
      reviewToken: validToken,
      customerEmail: 'buyer@example.com',
      rating: 5,
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.reviewToken).toBe('a'.repeat(64));
    }

    const bad = reviewSubmissionSchema.safeParse({
      productId: PRODUCT_ID,
      orderId: ORDER_ID,
      reviewToken: 'not-a-valid-hmac',
      customerEmail: 'buyer@example.com',
      rating: 5,
    });
    expect(bad.success).toBe(false);
  });

  it('should validate rating range', () => {
    const result = reviewSubmissionSchema.safeParse({
      productId: PRODUCT_ID,
      customerEmail: 'test@example.com',
      rating: 6,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toBe('Rating must be at most 5');
    }
  });

  it('should validate email format', () => {
    const result = reviewSubmissionSchema.safeParse({
      productId: PRODUCT_ID,
      customerEmail: 'invalid-email',
      rating: 5,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toBe('Invalid email format');
    }
  });

  it('should validate UUIDs for productId, merchantId, and orderId', () => {
    const badProduct = reviewSubmissionSchema.safeParse({
      productId: 'invalid-uuid',
      customerEmail: 'test@example.com',
      rating: 5,
    });
    expect(badProduct.success).toBe(false);

    const badMerchant = reviewSubmissionSchema.safeParse({
      productId: PRODUCT_ID,
      merchantId: 'not-a-uuid',
      customerEmail: 'test@example.com',
      rating: 5,
    });
    expect(badMerchant.success).toBe(false);

    const badOrder = reviewSubmissionSchema.safeParse({
      productId: PRODUCT_ID,
      orderId: 'not-a-uuid',
      customerEmail: 'test@example.com',
      rating: 5,
    });
    expect(badOrder.success).toBe(false);
  });
});
