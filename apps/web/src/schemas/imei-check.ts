import {
  IMEI_SERVICE_TIERS,
  type ImeiServiceTierKey,
  isImeiServiceTierKey,
} from '@baci/shared/imei';
import { z } from 'zod';
import { RouteIdentifierSchema } from './route-identifier';

export const imeiCheckSchema = z
  .object({
    clientCapabilities: z
      .array(z.string().trim().min(1).max(64))
      .max(10)
      .optional()
      .default([]),
    device: z.enum(['smartphone', 'tablet', 'laptop', 'watch']).optional(),
    // Accepts an IMEI (15 digits) or an Apple serial (8–14 alphanumeric). The
    // route enforces the exact rule for the selected tier's identifier type.
    imei: z
      .string()
      .regex(/^[A-Za-z0-9]{8,15}$/, 'Enter a valid IMEI or serial number'),
    merchantSlug: RouteIdentifierSchema.optional(),
    // 'piggyvest_wallet' starts a PIN-protected PiggyVest wallet payment
    // instead of debiting store credit (dark; see wallet pay).
    paymentMethod: z
      .enum(['store_credit', 'piggyvest_wallet'])
      .optional()
      .default('store_credit'),
    paymentCurrency: z.enum(['NGN', 'USDT']).optional().default('NGN'),
    tier: z
      .string()
      .default('full')
      .refine(
        (value): value is ImeiServiceTierKey => isImeiServiceTierKey(value),
        {
          error: 'Invalid service tier',
        }
      ),
  })
  .superRefine((value, context) => {
    if (
      value.paymentCurrency === 'USDT' &&
      value.paymentMethod !== 'store_credit'
    ) {
      context.addIssue({
        code: 'custom',
        message: 'USDT is only supported with store wallet payments',
        path: ['paymentCurrency'],
      });
    }
    if (
      value.device &&
      isImeiServiceTierKey(value.tier) &&
      !IMEI_SERVICE_TIERS[value.tier].deviceCategories.some(
        (category) => category === value.device
      )
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Selected device is not supported by this service tier',
        path: ['device'],
      });
    }
  });

export type ImeiCheckInput = z.infer<typeof imeiCheckSchema>;
