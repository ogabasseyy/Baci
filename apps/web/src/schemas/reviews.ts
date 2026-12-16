import { z } from 'zod';
import { sanitizeEmail, sanitizeText } from '@/lib/sanitize-core';

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeOptionalId(value: unknown): unknown {
  if (value === null || value === undefined || value === '') {
    return undefined;
  }
  return value;
}

function normalizeOptionalString(value: unknown): unknown {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  if (value === null || value === undefined) {
    return undefined;
  }
  return value;
}

function normalizeReviewSubmissionPayload(raw: unknown): unknown {
  if (!isPlainRecord(raw)) {
    return raw;
  }

  return {
    productId: raw.productId ?? raw.product_id,
    merchantId: normalizeOptionalId(raw.merchantId ?? raw.merchant_id),
    orderId: normalizeOptionalId(raw.orderId ?? raw.order_id),
    reviewToken: normalizeOptionalString(
      raw.reviewToken ?? raw.review_token ?? raw.rt
    ),
    customerEmail: raw.customerEmail ?? raw.customer_email,
    customerName: raw.customerName ?? raw.customer_name,
    rating: raw.rating,
    title: raw.title,
    body: raw.body,
  };
}

/**
 * Review Submission Schema
 *
 * Validates and sanitizes review submissions (accepting both camelCase and
 * snake_case storefront payloads). `merchantId` is optional because
 * `POST /api/reviews` resolves & verifies `product.merchant_id` authoritatively.
 */
const reviewSubmissionObjectSchema = z.object({
  productId: z.uuid('Invalid product ID'),
  merchantId: z.uuid('Invalid merchant ID').optional(),
  orderId: z.uuid('Invalid order ID').optional(),
  reviewToken: z
    .string()
    .toLowerCase()
    .regex(/^[0-9a-f]{64}$/, 'Invalid review verification token')
    .optional(),
  customerEmail: z
    .string()
    .trim()
    .pipe(z.email('Invalid email format').max(254, 'Email too long'))
    .transform(sanitizeEmail),
  customerName: z
    .string()
    .max(100, 'Name too long')
    .optional()
    .nullable()
    .transform((val) => (val ? sanitizeText(val, 100) : val)),
  rating: z
    .int('Rating must be an integer')
    .min(1, 'Rating must be at least 1')
    .max(5, 'Rating must be at most 5'),
  title: z
    .string()
    .max(200, 'Title too long')
    .optional()
    .nullable()
    .transform((val) => (val ? sanitizeText(val, 200) : val)),
  body: z
    .string()
    .max(5000, 'Review body too long')
    .optional()
    .nullable()
    .transform((val) => (val ? sanitizeText(val, 5000) : val)),
});

export const reviewSubmissionSchema = z.preprocess(
  normalizeReviewSubmissionPayload,
  reviewSubmissionObjectSchema
);

export type ReviewSubmissionInput = z.infer<typeof reviewSubmissionSchema>;
