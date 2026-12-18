import { z } from 'zod';

const activeAccountFields = {
  account_number: z.string().min(1),
  bank_name: z.string().nullable(),
  account_name: z.string().nullable(),
  expires_at: z.string().min(1),
};

/** Result of public.request_piggyvest_order_account. */
export const requestOrderAccountResultSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('active'), ...activeAccountFields }),
  z.object({
    outcome: z.literal('pending'),
    reference: z.string().min(1).optional(),
  }),
  z.object({
    outcome: z.literal('created'),
    reference: z.string().min(1),
    amount_kobo: z.number().int().positive(),
    expiry_minutes: z.number().int().positive(),
    wallet_id: z.string().min(1),
  }),
  z.object({
    outcome: z.literal('ineligible'),
    reason: z.string().optional(),
  }),
]);

/** Result of public.get_piggyvest_order_account_status. */
export const orderAccountStatusResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('none') }),
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('received') }),
  z.object({ status: z.literal('active'), ...activeAccountFields }),
]);

export type OrderAccountStatus = z.infer<typeof orderAccountStatusResultSchema>;
