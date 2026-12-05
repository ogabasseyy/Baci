import { useQuery } from '@tanstack/react-query';
import { CONFIG } from '@/lib/config';
import { getCustomerSavingsApiClient } from '@/lib/customer-savings-api';
import { pickMerchantId } from '@/lib/pick-merchant-id';
import {
  SANTA_SAVINGS_API_PATH,
  santaCampaignSchema,
} from '@/schemas/santa-savings';
import { useAuthStore } from '@/stores/auth-store';

const SANTA_REFRESH_INTERVAL_MS = 15_000;
const WALLET_PREVIEW_REFRESH_INTERVAL_MS = 60_000;

export type SantaPlanSetup = {
  targetPercent: number;
  deadline: string;
  closesAt?: string;
  today: string;
  autoDebitEnabled: boolean;
};

export function useSantaSavings(
  watch: boolean | 'wallet' = false,
  active = true
) {
  const isAuthInitialized = useAuthStore((state) => state.isInitialized);
  const userId = useAuthStore((state) => state.user?.id);
  const authMerchantId = useAuthStore((state) => state.merchantId);
  const merchantId = pickMerchantId(authMerchantId, CONFIG.MERCHANT_ID);
  const merchantSlug = CONFIG.MERCHANT_SLUG;
  const queryKey = ['santa-savings', merchantId, merchantSlug, userId] as const;
  const isWallet = watch === 'wallet';
  const campaign = useQuery<ReturnType<typeof santaCampaignSchema.parse>>({
    // Campaign discovery needs an authoritative read even for first-time shoppers.
    enabled: Boolean(
      active && isAuthInitialized && userId && (merchantId || merchantSlug)
    ),
    queryKey,
    retry: false,
    // Reuse a successful Wallet preview across brief focus and app transitions.
    ...(isWallet
      ? {
          staleTime: (query) =>
            query.state.status === 'success'
              ? WALLET_PREVIEW_REFRESH_INTERVAL_MS
              : 0,
        }
      : {}),
    // The Wallet preview can refresh less often than date and eligibility checks in setup.
    refetchInterval: isWallet
      ? (query) => {
          const phase = query.state.data?.phase;
          return phase === 'upcoming' || phase === 'open'
            ? WALLET_PREVIEW_REFRESH_INTERVAL_MS
            : false;
        }
      : watch
        ? SANTA_REFRESH_INTERVAL_MS
        : false,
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
