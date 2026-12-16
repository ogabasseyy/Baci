import { POSTHOG_DISTINCT_ID_REGEX } from '@baci/shared/contracts';
import { z } from 'zod';

export const orderAdTrackingSchema = z
  .looseObject({
    fbp: z.string().optional(),
    fbc: z.string().optional(),
    userIp: z.string().optional(),
    userAgent: z.string().optional(),
    limitedDataUse: z.boolean().optional(),
    marketingConsent: z.boolean().optional(),
    analyticsConsent: z.boolean().optional(),
    twclid: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,256}$/)
      .optional(),
    posthog_distinct_id: z
      .string()
      .trim()
      .regex(POSTHOG_DISTINCT_ID_REGEX)
      .refine((value) => !value.includes('@'))
      .optional(),
  })
  .optional();
