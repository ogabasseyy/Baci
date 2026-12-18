import { z } from 'zod';

const planSchema = z.object({
  goalId: z.uuid(),
  goalStatus: z.enum(['active', 'paused', 'completed', 'cancelled', 'spent']),
  device: z.string(),
  devicePrice: z.number().finite().positive(),
  targetPercent: z.literal([70, 75, 80, 85, 90, 95, 100]),
  saved: z.number().finite().nonnegative(),
  target: z.number().finite().positive(),
  canWrite: z.boolean(),
  requiresGoodDeed: z.boolean(),
  decision: z.enum(['approved', 'review']).nullable(),
  verifiedAmount: z.number().finite().nonnegative().nullable(),
});

// These objects strip RPC fields outside the public campaign and plan contracts.
export const santaSavingsCampaignResponseSchema = z.discriminatedUnion(
  'phase',
  [
    z.object({ phase: z.literal('disabled'), plan: z.null() }),
    z.object({
      phase: z.enum(['upcoming', 'open', 'closed']),
      plan: planSchema.nullable(),
      autoDebitEnabled: z.boolean(),
      opensOn: z.iso.date(),
      deadline: z.iso.date(),
      today: z.iso.date(),
      // Older versions of the campaign RPC returned only the Lagos dates.
      opensAt: z.iso.datetime({ offset: true }).optional(),
      closesAt: z.iso.datetime({ offset: true }).optional(),
    }),
  ]
);
