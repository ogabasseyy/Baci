import { z } from 'zod';

const orderFields = {
  quote_id: z.uuid(),
  partner_order_id: z.string().trim().min(1).max(128),
  recipient: z.strictObject({
    name: z.string().trim().min(1).max(160),
    phone: z.string().regex(/^\+[1-9][0-9]{7,14}$/),
    email: z.email().max(254),
  }),
};

const paidOrderSchema = z.strictObject({
  ...orderFields,
  settlement_method: z.undefined().optional(),
  payment: z.strictObject({
    source: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
    reference: z.string().trim().min(1).max(200),
    amount_minor: z.number().int().positive(),
    currency: z.literal('NGN'),
  }),
});

const creditOrderSchema = z.strictObject({
  ...orderFields,
  // The credit reference also appears on the merchant's invoice.
  partner_order_id: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_.:/-]{1,128}$/),
  settlement_method: z.literal('ship_on_credit'),
  square_payment_reference: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,128}$/),
});

export const orderSchema = z.discriminatedUnion('settlement_method', [
  paidOrderSchema,
  creditOrderSchema,
]);
