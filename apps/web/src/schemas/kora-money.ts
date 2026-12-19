import { z } from 'zod';

// Kora verifies amounts as either JSON numbers or decimal strings.
export const koraMoney = z
  .union([
    z.number(),
    z
      .string()
      .regex(/^\d+(?:\.\d{1,2})?$/)
      .transform(Number),
  ])
  .pipe(z.number().nonnegative().multipleOf(0.01));

// Legacy WAL-<nonce> deposits were initialized with merchant-borne fees.
// Persist the new policy in the server-generated reference across retries.
export const KORA_CUSTOMER_FEE_WALLET_PREFIX = 'WAL-KC-';
