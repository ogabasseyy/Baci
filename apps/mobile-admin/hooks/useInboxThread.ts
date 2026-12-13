import {
  type InfiniteData,
  useInfiniteQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useInboxRealtime } from '@/hooks/useInboxRealtime';
import { useMerchant } from '@/hooks/useMerchant';
import {
  inboxConversationsKey,
  inboxThreadKey,
  inboxWaitingCountKey,
} from '@/lib/inbox-query-keys';
import { fetchInboxThread } from '@/lib/merchant-inbox-api';
import { markInboxConversationRead } from '@/lib/merchant-inbox-extra-api';
import { sortInboxMessages } from '@/lib/merchant-inbox-format';
import type {
  InboxConversationsPage,
  InboxMessage,
  InboxThreadPage,
} from '@/schemas/merchant-inbox';

const FALLBACK_POLL_MS = 15_000;
const REALTIME_FALLBACK_POLL_MS = 60_000;

/**
 * One conversation. Page 0 is the newest messages; "load earlier" fetches the
 * page before the oldest one the server told us about.
 *
 * Refreshes ONLY page 0 on realtime wakeups or fallback poll ticks so loading
 * older history never causes multi-page polling amplification.
 */
export function useInboxThread(conversationId: number) {
  const { merchant } = useMerchant();
  const merchantId = merchant?.id;
  const queryClient = useQueryClient();
  const ownershipTokenRef = useRef<string | undefined>(undefined);
  const markedReadForRef = useRef<number | null>(null);
  const refreshingLatestRef = useRef(false);

  const query = useInfiniteQuery({
    enabled: !!merchantId,
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (lastPage: InboxThreadPage) =>
      lastPage.hasOlder && lastPage.nextBefore
        ? lastPage.nextBefore
        : undefined,
    queryFn: ({ pageParam }: { pageParam: number | undefined }) =>
      fetchInboxThread(conversationId, pageParam, ownershipTokenRef.current),
    queryKey: inboxThreadKey(merchantId, conversationId),
    staleTime: 5_000,
  });

  const latestPage = query.data?.pages[0];
  const conversation = latestPage?.conversation ?? null;
  if (latestPage?.ownershipToken) {
    ownershipTokenRef.current = latestPage.ownershipToken;
  }

  /** Refreshes only the newest page in place without refetching older pages. */
  const refreshLatestPage = async (): Promise<InboxMessage[]> => {
    if (!merchantId || refreshingLatestRef.current) {
      return (query.data?.pages ?? []).flatMap((page) => page.messages);
    }
    refreshingLatestRef.current = true;
    try {
      const fresh = await fetchInboxThread(
        conversationId,
        undefined,
        ownershipTokenRef.current
      );
      if (fresh.ownershipToken) {
        ownershipTokenRef.current = fresh.ownershipToken;
      }
      queryClient.setQueryData<
        InfiniteData<InboxThreadPage, number | undefined>
      >(inboxThreadKey(merchantId, conversationId), (current) => {
        if (!current || current.pages.length === 0) {
          return { pages: [fresh], pageParams: [undefined] };
        }
        const [, ...olderPages] = current.pages;
        return { ...current, pages: [fresh, ...olderPages] };
      });
      return fresh.messages;
    } finally {
      refreshingLatestRef.current = false;
    }
  };

  const refreshLatestRef = useRef(refreshLatestPage);
  refreshLatestRef.current = refreshLatestPage;

  const { connected: realtimeConnected } = useInboxRealtime({
    merchantId,
    enabled: !!merchantId,
    onWakeup: (signal) => {
      if (
        signal.conversationId === undefined ||
        signal.conversationId === conversationId
      ) {
        void refreshLatestRef.current().catch(() => undefined);
      }
    },
  });

  useEffect(() => {
    if (!merchantId) return;
    const intervalMs = realtimeConnected
      ? REALTIME_FALLBACK_POLL_MS
      : FALLBACK_POLL_MS;
    const timer = setInterval(() => {
      void refreshLatestRef.current().catch(() => undefined);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [merchantId, realtimeConnected]);

  // Clear the conversation's unread count once when opened with unread items.
  useEffect(() => {
    if (
      !merchantId ||
      !conversation ||
      conversation.unreadCount <= 0 ||
      markedReadForRef.current === conversationId
    ) {
      return;
    }
    markedReadForRef.current = conversationId;
    // Optimistically clear unread badge in cached conversation lists.
    queryClient.setQueriesData<InfiniteData<InboxConversationsPage, number>>(
      { queryKey: inboxConversationsKey(merchantId) },
      (data) => {
        if (!data) return data;
        return {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            conversations: page.conversations.map((item) =>
              item.id === conversationId ? { ...item, unreadCount: 0 } : item
            ),
          })),
        };
      }
    );
    void markInboxConversationRead(conversationId, ownershipTokenRef.current)
      .then(() => {
        void queryClient.invalidateQueries({
          queryKey: inboxWaitingCountKey(merchantId),
        });
      })
      .catch(() => {
        markedReadForRef.current = null;
      });
  }, [conversation, conversationId, merchantId, queryClient]);

  const seen = new Set<number>();
  const messages = sortInboxMessages(
    (query.data?.pages ?? []).flatMap((page) => page.messages)
  ).filter((message) => {
    if (seen.has(message.id)) return false;
    seen.add(message.id);
    return true;
  });

  return {
    ...query,
    conversation,
    messages,
    merchantId,
    ownershipToken: latestPage?.ownershipToken ?? ownershipTokenRef.current,
    refreshLatestPage,
  };
}
