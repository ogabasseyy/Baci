import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { CONFIG } from '@/lib/config';
import { getCustomerSavingsApiClient } from '@/lib/customer-savings-api';
import { pickMerchantId } from '@/lib/pick-merchant-id';
import { useAuthStore } from '@/stores/auth-store';

export const SANTA_TARGETS = [70, 75, 80, 85, 90, 95, 100] as const;
export const SANTA_DATES = '7–25 December 2026';

export type SantaPlanSetup = {
  targetPercent: number;
  deadline: string;
  today: string;
  autoDebitEnabled: boolean;
};

const decisionSchema = z.enum(['approved', 'review']);
const planSchema = z.object({
  goalId: z.uuid(),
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
const campaignSchema = z.object({
  phase: z.enum(['disabled', 'upcoming', 'open', 'closed']),
  plan: planSchema.nullable(),
  deadline: z.iso.date().optional(),
  today: z.iso.date().optional(),
  autoDebitEnabled: z.boolean().default(false),
});
const receiptSchema = z.object({
  decision: decisionSchema,
  verifiedAmount: z.number().nonnegative(),
  alreadySubmitted: z.boolean().optional(),
});

export type SantaSavingsPlan = z.infer<typeof planSchema>;
export type SantaSavingsReceipt = z.infer<typeof receiptSchema>;
const path = '/api/storefront/customer/savings/santa';

export function useSantaSavings(watch = false) {
  const userId = useAuthStore((state) => state.user?.id);
  const authMerchantId = useAuthStore((state) => state.merchantId);
  const merchantId = pickMerchantId(authMerchantId, CONFIG.MERCHANT_ID);
  const merchantSlug = CONFIG.MERCHANT_SLUG;
  const queryKey = ['santa-savings', merchantId, merchantSlug, userId] as const;
  const campaign = useQuery({
    enabled: Boolean(userId && (merchantId || merchantSlug)),
    queryKey,
    retry: false,
    refetchInterval: watch ? 15_000 : false,
    queryFn: async ({ signal }) =>
      campaignSchema.parse(
        await getCustomerSavingsApiClient().fetchJson({
          expectedUserId: userId,
          path,
          query: { merchantId, merchantSlug },
          signal,
        })
      ),
  });
  return { campaign, merchantId, merchantSlug, queryKey, userId };
}

export async function submitSantaLetter(
  identity: {
    merchantId?: string | null;
    merchantSlug: string;
    userId: string;
  },
  body: { letter: string; goodDeed?: string }
) {
  return receiptSchema.parse(
    await getCustomerSavingsApiClient().fetchJson({
      body,
      expectedUserId: identity.userId,
      includeCsrf: true,
      method: 'POST',
      path,
      query: {
        merchantId: identity.merchantId,
        merchantSlug: identity.merchantSlug,
      },
    })
  );
}
