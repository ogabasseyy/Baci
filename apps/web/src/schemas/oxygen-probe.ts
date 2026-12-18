import { oxygenProbeCustomerSchema } from '@baci/shared/oxygen';
import { z } from 'zod';

export { oxygenProbeCustomerSchema };
export const oxygenProbeOtpSchema = z.object({
  otp: z.string().regex(/^\d{4,8}$/),
  token: z.string().max(16384).optional(),
});

export const oxygenProbeNameEnquirySchema = z.object({
  bank_code: z.string().regex(/^\d{3,10}$/),
  account_number: z.string().regex(/^\d{10}$/),
  phone_number: z.string().regex(/^234\d{10}$/),
});

export const oxygenProbeResumeSchema = z.object({
  reference: z.string().min(1).max(199),
  phone: z.string().regex(/^234\d{10}$/),
  newUserToken: z.string().max(16384),
  token: z.string().max(16384),
  expiresAt: z.number().finite().min(0),
  customerPath: z.enum(['new', 'existing', 'unknown']),
});

export const oxygenProbeCheckpointSchema = z
  .object({
    reference: z.string().max(199),
    phone: z.union([z.literal(''), z.string().regex(/^234\d{10}$/)]),
    newUserToken: z.string().max(16384),
    customerPath: z.enum(['new', 'existing', 'unknown']),
    createLocked: z.boolean(),
    retryAvailable: z.boolean(),
  })
  .strict()
  .refine(
    (state) =>
      (!state.reference ||
        (state.createLocked &&
          Boolean(state.phone) &&
          !state.retryAvailable)) &&
      (!state.retryAvailable || (state.createLocked && !state.reference))
  );
