import { isInboxWindowContinuous } from '@baci/shared';
import {
  type InfiniteData,
  useInfiniteQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  type CachedInboxThreadPage,
  clearConversationListUnread,
  flattenUniqueMessages,
  mergeRefreshedFirstPage,
  readServerWindowSnapshot,
  serializeServerWindow,
} from '@/hooks/inbox-thread-window';
import { useInboxRealtime } from '@/hooks/useInboxRealtime';
import { useMerchant } from '@/hooks/useMerchant';
import {
  inboxConversationsKey,
  inboxThreadKey,
  inboxWaitingCountKey,
} from '@/lib/inbox-query-keys';
import { fetchInboxThread } from '@/lib/merchant-inbox-api';
import { markInboxConversationRead } from '@/lib/merchant-inbox-extra-api';
import type {
  InboxConversationsPage,
  InboxMessage,
  InboxThreadPage,
} from '@/schemas/merchant-inbox';

const FALLBACK_POLL_MS = 15_000;
const REALTIME_FALLBACK_POLL_MS = 60_000;

/**
 * One conversation. Page 0 is the newest messages; "load earlier" fetches older
 * pages while coordinating page-0 refreshes with in-flight pagination.
 */
export function useInboxThread(
  conversationId: number,
  options?: { isFocused?: boolean }
) {
  const isFocused = options?.isFocused ?? true;
  const [isAppActive, setIsAppActive] = useState(
    () => (AppState.currentState ?? 'active') === 'active'
  );
  useEffect(() => {
    setIsAppActive((AppState.currentState ?? 'active') === 'active');
    const sub = AppState.addEventListener?.('change', (nextState) => {
      setIsAppActive(nextState === 'active');
    });
    return () => sub?.remove?.();
  }, []);
  const canAcknowledgeRead = isFocused && isAppActive;
  const canAcknowledgeReadRef = useRef(canAcknowledgeRead);
  canAcknowledgeReadRef.current = canAcknowledgeRead;
  const { merchant } = useMerchant();
  const merchantId = merchant?.id;
  const queryClient = useQueryClient();
  const ownershipTokenRef = useRef<string | undefined>(undefined);
  const acknowledgedReadRef = useRef({ conversationId, watermark: -1 });
  if (acknowledgedReadRef.current.conversationId !== conversationId) {
    acknowledgedReadRef.current = { conversationId, watermark: -1 };
  }
  const markReadInFlightRef = useRef(false);
  const activeRefreshRef = useRef<Promise<InboxMessage[]> | null>(null);
  const activeNextPageRef = useRef<Promise<unknown> | null>(null);

  const queryKey = inboxThreadKey(merchantId, conversationId);

  const query = useInfiniteQuery({
    enabled: !!merchantId,
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (lastPage: CachedInboxThreadPage) =>
      lastPage.hasOlder && lastPage.nextBefore
        ? lastPage.nextBefore
        : undefined,
    queryFn: async ({
      pageParam,
    }: {
      pageParam: number | undefined;
    }): Promise<CachedInboxThreadPage> => {
      const result = await fetchInboxThread(
        conversationId,
        pageParam,
        ownershipTokenRef.current
      );
      return pageParam === undefined
        ? { ...result, serverWindow: serializeServerWindow(result) }
        : result;
    },
    queryKey,
    staleTime: 5_000,
  });

  const latestPage = query.data?.pages[0];
  const conversation = latestPage?.conversation ?? null;
  const direct = conversationId >= 4_000_000_000_000;
  const visibleReceipt = direct
    ? query.data?.pages.find((page) => page.ownershipToken)?.ownershipToken
    : latestPage?.ownershipToken;
  if (visibleReceipt || direct) ownershipTokenRef.current = visibleReceipt;

  /** Serializes older-page fetches behind any active page-0 refresh. */
  const fetchNextPage = async (
    ...args: Parameters<typeof query.fetchNextPage>
  ) => {
    if (activeRefreshRef.current) {
      await activeRefreshRef.current.catch(() => undefined);
    }
    const run = query.fetchNextPage(...args);
    activeNextPageRef.current = run;
    try {
      return await run;
    } finally {
      if (activeNextPageRef.current === run) {
        activeNextPageRef.current = null;
      }
    }
  };

  /** Refreshes page 0 in place while coordinating with in-flight pagination. */
  const refreshLatestPage = async (options?: {
    forceFresh?: boolean;
  }): Promise<InboxMessage[]> => {
    if (!merchantId) return [];
    if (activeRefreshRef.current) {
      if (!options?.forceFresh) {
        return activeRefreshRef.current;
      }
      await activeRefreshRef.current.catch(() => undefined);
    }

    const run = (async () => {
      const fresh = await fetchInboxThread(
        conversationId,
        undefined,
        ownershipTokenRef.current
      );
      if (fresh.ownershipToken) {
        ownershipTokenRef.current = fresh.ownershipToken;
      }
      const cachedData =
        queryClient.getQueryData<
          InfiniteData<CachedInboxThreadPage, number | undefined>
        >(queryKey);
      const previousSnapshot = readServerWindowSnapshot(cachedData?.pages[0]);
      const continuous = previousSnapshot.initialized
        ? isInboxWindowContinuous(previousSnapshot, fresh)
        : !cachedData?.pages.length;

      if (!continuous) {
        // Cancel obsolete pre-burst pagination so it cannot restore old pages.
        await queryClient.cancelQueries({ queryKey });
      } else if (activeNextPageRef.current) {
        // Let the user's in-flight older page land before merging page 0.
        await activeNextPageRef.current.catch(() => undefined);
      }
      if (queryClient.isFetching({ queryKey }) > 0) {
        await queryClient.cancelQueries({ queryKey });
      }

      let returnedMessages = fresh.messages;
      queryClient.setQueryData<
        InfiniteData<CachedInboxThreadPage, number | undefined>
      >(queryKey, (current) => {
        const next = mergeRefreshedFirstPage(current, fresh);
        returnedMessages = next.pages.flatMap((page) => page.messages);
        return next;
      });
      if (fresh.conversation.unreadCount > 0) {
        markReadIfNeeded(fresh.conversation, fresh.messages);
      }
      return returnedMessages;
    })();

    activeRefreshRef.current = run;
    try {
      return await run;
    } finally {
      if (activeRefreshRef.current === run) {
        activeRefreshRef.current = null;
      }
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

  // Clear unread items on open and whenever new unread messages arrive while
  // the thread stays open, retrying on subsequent refreshes after failures.
  const markReadIfNeeded = (
    target: InboxThreadPage['conversation'] | null,
    pageMessages: InboxMessage[]
  ) => {
    if (
      !merchantId ||
      !target ||
      (direct && !ownershipTokenRef.current) ||
      target.unreadCount <= 0 ||
      !canAcknowledgeReadRef.current ||
      (AppState.currentState ?? 'active') !== 'active' ||
      markReadInFlightRef.current
    )
      return;
    const watermark = pageMessages.reduce(
      (max, m) => Math.max(max, m.id),
      target.lastMessage?.id ?? 0
    );
    if (watermark <= acknowledgedReadRef.current.watermark) {
      return;
    }
    markReadInFlightRef.current = true;
    queryClient.setQueriesData<InfiniteData<InboxConversationsPage, number>>(
      { queryKey: inboxConversationsKey(merchantId) },
      (data) => clearConversationListUnread(data, conversationId)
    );
    void markInboxConversationRead(conversationId, ownershipTokenRef.current)
      .then(() => {
        if (acknowledgedReadRef.current.conversationId === conversationId) {
          acknowledgedReadRef.current.watermark = Math.max(
            acknowledgedReadRef.current.watermark,
            watermark
          );
        }
        void queryClient.invalidateQueries({
          queryKey: inboxWaitingCountKey(merchantId),
        });
      })
      .catch(() => undefined)
      .finally(() => {
        markReadInFlightRef.current = false;
      });
  };

  const markReadIfNeededRef = useRef(markReadIfNeeded);
  markReadIfNeededRef.current = markReadIfNeeded;

  useEffect(() => {
    if (
      !canAcknowledgeRead ||
      (direct && !visibleReceipt) ||
      !merchantId ||
      !conversation ||
      conversation.id !== conversationId
    )
      return;
    markReadIfNeededRef.current(conversation, latestPage?.messages ?? []);
  }, [
    canAcknowledgeRead,
    conversation,
    conversationId,
    latestPage?.messages,
    visibleReceipt,
    direct,
    merchantId,
  ]);

  const messages = flattenUniqueMessages(query.data?.pages);

  return {
    ...query,
    conversation,
    fetchNextPage,
    messages,
    merchantId,
    ownershipToken: visibleReceipt ?? ownershipTokenRef.current,
    refreshLatestPage,
  };
}
