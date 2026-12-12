import { z } from 'zod';
import { partnerInvoicePaymentSchema } from './partner-order-tracking';

export const partnerInstallmentResultSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('created'),
    reference: z.string().min(1),
    wallet_id: z.string().min(1),
    expiry_minutes: z.int().positive(),
  }),
  z.object({
    outcome: z.literal('active'),
    // Match the labels used by attach_piggyvest_order_account when
    // the signed reservation event omits the optional display names.
    account: partnerInvoicePaymentSchema.shape.account.unwrap().extend({
      account_name: z
        .string()
        .nullish()
        .transform((name) => name?.trim() || 'Account'),
      bank_name: z
        .string()
        .nullish()
        .transform((name) => name?.trim() || 'Bank transfer'),
    }),
  }),
  z.object({
    outcome: z.enum([
      'pending',
      'received',
      'paid',
      'review',
      'not_found',
      'conflict',
      'closed',
      'expired',
      'amount_exceeds_balance',
      'in_progress',
    ]),
  }),
]);
