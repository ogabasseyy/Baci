import {
  createEmptyInboxWindowSnapshot,
  type InboxWindowSnapshot,
  isInboxWindowContinuous,
  snapshotInboxWindow,
} from '@baci/shared';
import {
  type InfiniteData,
  useInfiniteQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { mergeRefreshedFirstPage } from '@/hooks/inbox-thread-window';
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
 * Refreshes ONLY page 0 on realtime wakeups or fallback poll ticks, merging
 * overlapping messages so older boundary messages are never dropped and
 * coordinating cache writes with in-flight pagination.
 */
export function useInboxThread(conversationId: number) {
  const { merchant } = useMerchant();
  const merchantId = merchant?.id;
  const queryClient = useQueryClient();
  const ownershipTokenRef = useRef<string | undefined>(undefined);
  const markedReadForRef = useRef<number | null>(null);
  const markReadInFlightRef = useRef(false);
  const activeRefreshRef = useRef<Promise<InboxMessage[]> | null>(null);
  const activeNextPageRef = useRef<Promise<unknown> | null>(null);
  const fetchedWindowRef = useRef<{
    conversationId: number;
    snapshot: InboxWindowSnapshot;
  }>({ conversationId, snapshot: createEmptyInboxWindowSnapshot() });
  if (fetchedWindowRef.current.conversationId !== conversationId) {
    fetchedWindowRef.current = {
      conversationId,
      snapshot: createEmptyInboxWindowSnapshot(),
    };
  }

  const queryKey = inboxThreadKey(merchantId, conversationId);

  const query = useInfiniteQuery({
    enabled: !!merchantId,
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (lastPage: InboxThreadPage) =>
      lastPage.hasOlder && lastPage.nextBefore
        ? lastPage.nextBefore
        : undefined,
    queryFn: async ({ pageParam }: { pageParam: number | undefined }) => {
      const result = await fetchInboxThread(
        conversationId,
        pageParam,
        ownershipTokenRef.current
      );
      if (pageParam === undefined) {
        fetchedWindowRef.current = {
          conversationId,
          snapshot: snapshotInboxWindow(result),
        };
      }
      return result;
    },
    queryKey,
    staleTime: 5_000,
  });

  const latestPage = query.data?.pages[0];
  const conversation = latestPage?.conversation ?? null;
  if (latestPage?.ownershipToken) {
    ownershipTokenRef.current = latestPage.ownershipToken;
  }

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

  /**
   * Refreshes only the newest page in place without refetching older pages.
   * Coordinates with in-flight pagination so stale older-page results cannot
   * overwrite a refreshed or burst-reset cache.
   */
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
      const previousSnapshot = fetchedWindowRef.current.snapshot;
      const continuous = isInboxWindowContinuous(previousSnapshot, fresh);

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
        InfiniteData<InboxThreadPage, number | undefined>
      >(queryKey, (current) => {
        const next = mergeRefreshedFirstPage(current, fresh, previousSnapshot);
        returnedMessages = next.pages.flatMap((page) => page.messages);
        return next;
      });
      fetchedWindowRef.current = {
        conversationId,
        snapshot: snapshotInboxWindow(fresh),
      };
      if (fresh.conversation.unreadCount > 0) {
        markReadIfNeeded(fresh.conversation);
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

  // Clear the conversation's unread count when opened with unread items and
  // retry on subsequent refreshes if the initial server request fails.
  const markReadIfNeeded = (target: InboxThreadPage['conversation'] | null) => {
    if (
      !merchantId ||
      !target ||
      target.unreadCount <= 0 ||
      markedReadForRef.current === conversationId ||
      markReadInFlightRef.current
    ) {
      return;
    }
    markReadInFlightRef.current = true;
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
        markedReadForRef.current = conversationId;
        void queryClient.invalidateQueries({
          queryKey: inboxWaitingCountKey(merchantId),
        });
      })
      .catch(() => {
        markedReadForRef.current = null;
      })
      .finally(() => {
        markReadInFlightRef.current = false;
      });
  };

  const markReadIfNeededRef = useRef(markReadIfNeeded);
  markReadIfNeededRef.current = markReadIfNeeded;

  useEffect(() => {
    if (!merchantId || !conversation || conversation.id !== conversationId) {
      return;
    }
    markReadIfNeededRef.current(conversation);
  }, [conversation, conversationId, merchantId]);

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
    fetchNextPage,
    messages,
    merchantId,
    ownershipToken: latestPage?.ownershipToken ?? ownershipTokenRef.current,
    refreshLatestPage,
  };
}
