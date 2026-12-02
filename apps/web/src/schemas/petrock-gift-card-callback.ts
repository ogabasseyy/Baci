import { z } from 'zod';

export const petrockGiftCardCallbackContract = {
  token: z.string().regex(/^[a-f0-9]{64}$/),
  payload: z.object({
    reference_id: z.uuid(),
    // Mirrors the supplier ID accepted by record_gift_card_petrock_submission.
    order_id: z.union([
      z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
      z.number().int().positive().transform(String),
    ]),
    status: z
      .enum(['success', 'reject', 'rejected'])
      .transform((status) => (status === 'rejected' ? 'reject' : status)),
  }),
};
