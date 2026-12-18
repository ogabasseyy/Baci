import type { QueryClient } from '@tanstack/react-query';
import {
  fetchMerchantPaymentSettings,
  merchantPaymentSettingsQueryKey,
} from '@/hooks/useMerchantPaymentSettings';

const CHECKOUT_PREFETCH_STALE_MS = 5 * 60 * 1000;

export function warmCheckoutEntry(
  queryClient: Pick<QueryClient, 'prefetchQuery'>
): void {
  void queryClient
    .prefetchQuery({
      queryKey: merchantPaymentSettingsQueryKey,
      queryFn: fetchMerchantPaymentSettings,
      staleTime: CHECKOUT_PREFETCH_STALE_MS,
    })
    .catch(() => undefined);
}
