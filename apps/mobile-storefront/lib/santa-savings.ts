import { useQuery } from '@tanstack/react-query';
import { CONFIG } from '@/lib/config';
import { getCustomerSavingsApiClient } from '@/lib/customer-savings-api';
import { pickMerchantId } from '@/lib/pick-merchant-id';
import {
  SANTA_SAVINGS_API_PATH,
  santaCampaignSchema,
} from '@/schemas/santa-savings';
import { useAuthStore } from '@/stores/auth-store';

export const SANTA_DATES = '7–25 December 2026';

export type SantaPlanSetup = {
  targetPercent: number;
  deadline: string;
  today: string;
  autoDebitEnabled: boolean;
};

export function useSantaSavings(watch = false) {
  const isAuthInitialized = useAuthStore((state) => state.isInitialized);
  const userId = useAuthStore((state) => state.user?.id);
  const authMerchantId = useAuthStore((state) => state.merchantId);
  const merchantId = pickMerchantId(authMerchantId, CONFIG.MERCHANT_ID);
  const merchantSlug = CONFIG.MERCHANT_SLUG;
  const queryKey = ['santa-savings', merchantId, merchantSlug, userId] as const;
  const campaign = useQuery({
    enabled: Boolean(
      isAuthInitialized && userId && (merchantId || merchantSlug)
    ),
    queryKey,
    retry: false,
    refetchInterval: watch ? 15_000 : false,
    queryFn: async ({ signal }) =>
      santaCampaignSchema.parse(
        await getCustomerSavingsApiClient().fetchJson({
          expectedUserId: userId,
          path: SANTA_SAVINGS_API_PATH,
          query: { merchantId, merchantSlug },
          signal,
        })
      ),
  });
  return {
    campaign,
    isAuthInitialized,
    merchantId,
    merchantSlug,
    queryKey,
    userId,
  };
}
