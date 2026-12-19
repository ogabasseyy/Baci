import { z } from 'zod';
import type { ServiceRoleClient } from '@/lib/payments/paid-order-side-effect-types';

function hasAtMostTwoDecimalPlaces(value: number) {
  const minorUnits = value * 100;
  return Math.abs(minorUnits - Math.round(minorUnits)) < 1e-9;
}

const moneyNumberSchema = z
  .number()
  .finite()
  .nonnegative()
  .refine(hasAtMostTwoDecimalPlaces, {
    error: 'must have at most two decimal places',
  });

export const moneyInputSchema = z.union([
  moneyNumberSchema,
  z
    .string()
    .regex(/^\+?\d+(?:\.\d{1,2})?$/, {
      error: 'must be a valid non-negative money amount',
    })
    .transform(Number)
    .pipe(moneyNumberSchema),
]);

export const paidOrderSideEffectTransactionSchema = z.looseObject({
  amount: moneyInputSchema,
  gateway_reference: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  id: z.string().trim().min(1),
  merchant_id: z.string().trim().min(1),
  order_id: z.string().trim().min(1),
  platform_fee: moneyInputSchema.nullish(),
});

const settlementGrossAmountSchema = z.union([
  z.number().finite().nonnegative(),
  z
    .string()
    .regex(/^\+?\d+(?:\.\d+)?$/, {
      error: 'must be a valid non-negative settlement amount',
    })
    .transform(Number)
    .pipe(z.number().finite().nonnegative()),
]);

export const settlementArgsSchema = z.object({
  allocatedGatewayFeeNgn: z.number().finite().min(0).optional(),
  externalGatewayReference: z.string().trim().min(1),
  settlementGateway: z.enum(['juicyway', 'korapay', 'paystack', 'piggyvest']),
  supabase: z.custom<ServiceRoleClient>(
    (value) =>
      value !== null &&
      typeof value === 'object' &&
      typeof (value as { rpc?: unknown }).rpc === 'function'
  ),
  transaction: z.looseObject({
    amount: settlementGrossAmountSchema,
    gateway_reference: z.string().nullable().optional(),
    merchant_id: z.string().trim().min(1),
    order_id: z.string().trim().min(1),
    platform_fee: moneyInputSchema.nullish(),
  }),
  orderPaymentMethod: z.string().trim().nullish().optional(),
  orderShippingProvider: z.string().trim().nullish().optional(),
  orderShippingFundingSource: z
    .enum(['customer_checkout', 'merchant_wallet'])
    .nullable()
    .optional(),
  orderShippingRetainedAmount: moneyInputSchema.nullish().optional(),
});
