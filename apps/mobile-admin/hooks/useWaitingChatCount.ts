import { useQuery } from '@tanstack/react-query';
import { useMerchant } from '@/hooks/useMerchant';
import { inboxWaitingCountKey } from '@/lib/inbox-query-keys';
import { fetchInboxWaitingCount } from '@/lib/merchant-inbox-extra-api';

const WAITING_COUNT_POLL_MS = 45_000;

/**
 * Lightweight count of shopper chats waiting for the store's reply (0 while
 * loading or on error). Calls the dedicated `/waiting-count` endpoint instead
 * of crawling multiple full conversation + customer-badge pages on Home.
 */
export function useWaitingChatCount(): { count: number; hasMore: boolean } {
  const { merchant } = useMerchant();
  const query = useQuery({
    enabled: !!merchant?.id,
    queryFn: fetchInboxWaitingCount,
    queryKey: inboxWaitingCountKey(merchant?.id),
    refetchInterval: WAITING_COUNT_POLL_MS,
    staleTime: 15_000,
  });

  return {
    count: query.data?.count ?? 0,
    hasMore: query.data?.hasMore ?? false,
  };
}
