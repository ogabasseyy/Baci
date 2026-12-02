import { z } from 'zod';

export const petrockGiftCardCallbackTokenSchema = z
  .string()
  .regex(/^[a-f0-9]{64}$/);

export const petrockGiftCardCallbackSchema = z.object({
  reference_id: z.uuid(),
  // Mirrors the supplier ID accepted by record_gift_card_petrock_submission.
  order_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  status: z.enum(['success', 'rejected']),
});
