import { z } from 'zod';

export const giftCardVoucherReceiptSchema = z.object({
  voucher_code: z.string().regex(/^[A-Z0-9][A-Z0-9-]{5,63}$/i),
});
