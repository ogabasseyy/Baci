import { z } from 'zod';

export const builderInteractionMerchantId = z.uuid();

export const builderInteractionPending = z.object({
  uid: z.string(),
  transaction: z.unknown(),
  subject: z.string().optional(),
  tokens: z
    .object({
      accessToken: z.string(),
      refreshToken: z.string(),
      expiresAt: z.number(),
    })
    .optional(),
  csrf: z.string().optional(),
  stage: z.enum(['upstream', 'consent', 'cancelled']),
  consentMerchantId: z.string().nullable().optional(),
  onboardingClientId: z.string().min(1).optional(),
  onboardingState: z.string().min(1).optional(),
  onboardingScope: z.string().min(1).optional(),
});

export type PendingInteraction = z.infer<typeof builderInteractionPending>;
