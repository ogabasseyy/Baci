import { useQuery } from '@tanstack/react-query';
import { inboxPriorChatsKey } from '@/lib/inbox-query-keys';
import { fetchInboxPriorConversations } from '@/lib/merchant-inbox-extra-api';

/** Earlier conversations from the same contact in this store's inbox. */
export function useInboxPriorChats({
  conversationId,
  merchantId,
  contactId,
}: {
  conversationId: number;
  merchantId: string | undefined;
  contactId: number | undefined;
}) {
  return useQuery({
    enabled: !!merchantId && !!contactId,
    queryFn: () => fetchInboxPriorConversations(conversationId),
    queryKey: inboxPriorChatsKey(merchantId, conversationId),
    staleTime: 60_000,
  });
}
