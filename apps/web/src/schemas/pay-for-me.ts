import {
  PAY_FOR_ME_MAX_NOTE_LENGTH,
  PAY_FOR_ME_MAX_PAYER_NAME_LENGTH,
  PAY_FOR_ME_TOKEN_REGEX,
} from '@baci/shared';
import { z } from 'zod';
import {
  sanitizeEmail,
  sanitizePhone,
  sanitizeText,
} from '@/lib/sanitize-core';

const optionalTrimmedText = (maxLength: number) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((val) => {
      if (!val) return undefined;
      const cleaned = sanitizeText(val).trim();
      return cleaned.length > 0 ? cleaned.slice(0, maxLength) : undefined;
    });

const optionalPayerEmail = z
  .string()
  .optional()
  .nullable()
  .transform((val) => {
    if (!val) return undefined;
    const trimmed = val.trim();
    return trimmed.length > 0 ? sanitizeEmail(trimmed) : undefined;
  })
  .refine((val) => val === undefined || z.email().safeParse(val).success, {
    message: 'Please enter a valid email address',
  });

export const payForMeOrderDetailsSchema = z
  .object({
    payer_name: optionalTrimmedText(PAY_FOR_ME_MAX_PAYER_NAME_LENGTH),
    payer_email: optionalPayerEmail,
    note: optionalTrimmedText(PAY_FOR_ME_MAX_NOTE_LENGTH),
  })
  .optional();

export type PayForMeOrderDetailsInput = z.infer<
  typeof payForMeOrderDetailsSchema
>;

export const payForMeTokenParamSchema = z
  .string()
  .trim()
  .regex(PAY_FOR_ME_TOKEN_REGEX, 'Invalid payment link token');

export const payForMeMerchantSlugSchema = z
  .string()
  .trim()
  .min(1, 'Merchant slug is required')
  .max(120)
  .transform((val) => val.toLowerCase());

const payForMeBillingAddressSchema = z
  .object({
    line1: z.string().min(1).max(200).optional(),
    city: z.string().min(1).max(100).optional(),
    state: z.string().max(100).optional(),
    country: z.string().length(2).optional(),
    zip_code: z.string().min(1).max(20).optional(),
  })
  .optional();

export const payForMeInitializeSchema = z.object({
  merchant_slug: payForMeMerchantSlugSchema,
  payer_name: z
    .string()
    .trim()
    .min(1, 'Your name is required')
    .max(PAY_FOR_ME_MAX_PAYER_NAME_LENGTH)
    .transform((val) => sanitizeText(val).trim()),
  payer_email: z.email().transform((val) => sanitizeEmail(val)),
  payer_phone: z
    .string()
    .trim()
    .min(5, 'A valid phone number is required')
    .max(30)
    .transform((val) => sanitizePhone(val)),
  gateway: z.enum(['paystack', 'korapay', 'juicyway']).optional(),
  payment_type: z.enum(['dva']).optional(),
  crypto_chain: z.enum(['TRX', 'ETH', 'MATIC', 'AVAXC']).optional(),
  crypto_currency: z.enum(['USDT', 'USDC']).optional(),
  billing_address: payForMeBillingAddressSchema,
});

export type PayForMeInitializeInput = z.infer<typeof payForMeInitializeSchema>;

export const payForMeCreditDirectSignSchema = z.object({
  merchant_slug: payForMeMerchantSlugSchema,
  payer_email: z.email().transform((val) => sanitizeEmail(val)),
  payer_name: optionalTrimmedText(PAY_FOR_ME_MAX_PAYER_NAME_LENGTH),
  payer_phone: z
    .string()
    .optional()
    .transform((val) => (val ? sanitizePhone(val) : undefined)),
});

export type PayForMeCreditDirectSignInput = z.infer<
  typeof payForMeCreditDirectSignSchema
>;

export const payForMeCreditDirectClientCompletionSchema = z
  .object({
    merchant_slug: payForMeMerchantSlugSchema,
    checkoutTransactionId: z.string().trim().min(1).max(200).optional(),
    sessionId: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .refine(
    ({ checkoutTransactionId, sessionId }) =>
      Boolean(checkoutTransactionId || sessionId),
    {
      message: 'A Credit Direct transaction or session reference is required',
    }
  );

export type PayForMeCreditDirectClientCompletionInput = z.infer<
  typeof payForMeCreditDirectClientCompletionSchema
>;

export const payForMeOxygenClaimSchema = z.object({
  merchant_slug: payForMeMerchantSlugSchema,
});

export const payForMeVerifyQuerySchema = z.object({
  reference: z.string().trim().min(3).max(200),
});
