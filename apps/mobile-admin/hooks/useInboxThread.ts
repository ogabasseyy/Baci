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

function mergeMessagesById(
  existing: InboxMessage[],
  incoming: InboxMessage[]
): InboxMessage[] {
  const byId = new Map<number, InboxMessage>();
  for (const item of existing) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return sortInboxMessages([...byId.values()]);
}

interface FetchedWindowSnapshot {
  ids: Set<number>;
  maxId: number;
}

function snapshotWindow(messages: InboxMessage[]): FetchedWindowSnapshot {
  const ids = new Set<number>();
  let maxId = 0;
  for (const item of messages) {
    ids.add(item.id);
    if (item.id > maxId) maxId = item.id;
  }
  return { ids, maxId };
}

function mergeRefreshedFirstPage(
  current: InfiniteData<InboxThreadPage, number | undefined> | undefined,
  fresh: InboxThreadPage,
  fetchedWindow: FetchedWindowSnapshot
): InfiniteData<InboxThreadPage, number | undefined> {
  if (!current || current.pages.length === 0) {
    return { pages: [fresh], pageParams: [undefined] };
  }
  const [prevFirst, ...olderPages] = current.pages;
  if (!prevFirst || prevFirst.messages.length === 0) {
    return { ...current, pages: [fresh, ...olderPages] };
  }
  const freshIds = new Set(fresh.messages.map((m) => m.id));
  const freshMinId =
    fresh.messages.length > 0
      ? fresh.messages.reduce(
          (min, m) => Math.min(min, m.id),
          Number.POSITIVE_INFINITY
        )
      : Number.POSITIVE_INFINITY;
  // Evaluate continuity strictly against server-fetched provider messages,
  // excluding individually appended local sends so a new send cannot mask a gap.
  const hasBaseline = fetchedWindow.ids.size > 0;
  const overlapsOrContiguous =
    !hasBaseline ||
    !fresh.hasOlder ||
    fresh.messages.length === 0 ||
    freshMinId <= fetchedWindow.maxId + 1 ||
    [...fetchedWindow.ids].some((id) => freshIds.has(id));

  if (!overlapsOrContiguous) {
    // A burst larger than one provider page arrived with no overlap: reset so
    // pagination walks continuously through the gap from `fresh.nextBefore`.
    const freshMaxId = fresh.messages.reduce(
      (max, m) => Math.max(max, m.id),
      0
    );
    const localNewer = prevFirst.messages.filter(
      (m) => !fetchedWindow.ids.has(m.id) && m.id > freshMaxId
    );
    const resetFirst: InboxThreadPage =
      localNewer.length > 0
        ? { ...fresh, messages: mergeMessagesById(localNewer, fresh.messages) }
        : fresh;
    return { pages: [resetFirst], pageParams: [undefined] };
  }

  const mergedFirst: InboxThreadPage = {
    ...fresh,
    messages: mergeMessagesById(prevFirst.messages, fresh.messages),
    hasOlder: prevFirst.hasOlder,
    nextBefore: prevFirst.nextBefore,
  };
  return { ...current, pages: [mergedFirst, ...olderPages] };
}

/**
 * One conversation. Page 0 is the newest messages; "load earlier" fetches the
 * page before the oldest one the server told us about.
 *
 * Refreshes ONLY page 0 on realtime wakeups or fallback poll ticks, merging
 * overlapping messages so older boundary messages are never dropped.
 */
export function useInboxThread(conversationId: number) {
  const { merchant } = useMerchant();
  const merchantId = merchant?.id;
  const queryClient = useQueryClient();
  const ownershipTokenRef = useRef<string | undefined>(undefined);
  const markedReadForRef = useRef<number | null>(null);
  const activeRefreshRef = useRef<Promise<InboxMessage[]> | null>(null);
  const fetchedWindowRef = useRef<{
    conversationId: number;
    snapshot: FetchedWindowSnapshot;
  }>({ conversationId, snapshot: { ids: new Set(), maxId: 0 } });
  if (fetchedWindowRef.current.conversationId !== conversationId) {
    fetchedWindowRef.current = {
      conversationId,
      snapshot: { ids: new Set(), maxId: 0 },
    };
  }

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
          snapshot: snapshotWindow(result.messages),
        };
      }
      return result;
    },
    queryKey: inboxThreadKey(merchantId, conversationId),
    staleTime: 5_000,
  });

  const latestPage = query.data?.pages[0];
  const conversation = latestPage?.conversation ?? null;
  if (latestPage?.ownershipToken) {
    ownershipTokenRef.current = latestPage.ownershipToken;
  }

  /**
   * Refreshes only the newest page in place without refetching older pages.
   * Shares and awaits any in-flight refresh; when `forceFresh` is true (e.g.
   * retrying an unconfirmed send), awaits the in-flight request then runs a
   * fresh read so reconciliation always reflects post-send server state.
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
      let returnedMessages = fresh.messages;
      const previousSnapshot = fetchedWindowRef.current.snapshot;
      queryClient.setQueryData<
        InfiniteData<InboxThreadPage, number | undefined>
      >(inboxThreadKey(merchantId, conversationId), (current) => {
        const next = mergeRefreshedFirstPage(current, fresh, previousSnapshot);
        returnedMessages = next.pages.flatMap((page) => page.messages);
        return next;
      });
      fetchedWindowRef.current = {
        conversationId,
        snapshot: snapshotWindow(fresh.messages),
      };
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
