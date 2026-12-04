import { z } from 'zod';

export const SANTA_TARGETS = [70, 75, 80, 85, 90, 95, 100] as const;
export const SANTA_SAVINGS_API_PATH = '/api/storefront/customer/savings/santa';

const decisionSchema = z.enum(['approved', 'review']);
const planSchema = z.object({
  goalId: z.uuid(),
  goalStatus: z
    .enum(['active', 'paused', 'completed', 'cancelled', 'spent'])
    .optional(),
  device: z.string(),
  devicePrice: z.number().positive(),
  targetPercent: z
    .number()
    .refine((value) => SANTA_TARGETS.some((target) => value === target)),
  saved: z.number().nonnegative(),
  target: z.number().positive(),
  canWrite: z.boolean(),
  requiresGoodDeed: z.boolean(),
  decision: decisionSchema.nullable(),
  verifiedAmount: z.number().nullable(),
});

export const santaCampaignSchema = z.object({
  phase: z.enum(['disabled', 'upcoming', 'open', 'closed']),
  plan: planSchema.nullable(),
  opensOn: z.iso.date().optional(),
  opensAt: z.iso.datetime({ offset: true }).optional(),
  deadline: z.iso.date().optional(),
  closesAt: z.iso.datetime({ offset: true }).optional(),
  today: z.iso.date().optional(),
  autoDebitEnabled: z.boolean().default(false),
});

export const santaLetterReceiptSchema = z.object({
  decision: decisionSchema,
  verifiedAmount: z.number().nonnegative(),
  alreadySubmitted: z.boolean().optional(),
});

export type SantaSavingsPlan = z.infer<typeof planSchema>;
