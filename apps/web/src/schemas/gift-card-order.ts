import { z } from 'zod';

export const giftCardOrderIdSchema = z.uuid();

export const giftCardOrderSchema = z.object({
  product_id: z.string(),
  amount_kobo: z.coerce.number().int().positive(),
  status: z.enum(['processing', 'refunded', 'fulfilled']),
  created_at: z.iso.datetime({ offset: true }).optional(),
});

export const giftCardVoucherEvidenceSchema = z.object({
  sealed_replay: z.string(),
});
