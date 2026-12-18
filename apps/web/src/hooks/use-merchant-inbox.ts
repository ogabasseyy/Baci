'use client';

import { useEffect, useRef, useState } from 'react';
import { useMerchantInboxRealtime } from '@/hooks/use-merchant-inbox-realtime';
import {
  INBOX_THREAD_POLL_MS,
  type MerchantInboxThreadState,
  useMerchantInboxThread,
} from '@/hooks/use-merchant-inbox-thread';
import {
  fetchMerchantInboxConversations,
  type MerchantInboxApiErrorCode,
} from '@/lib/merchant-inbox-api';
import type { MerchantInboxConversation } from '@/schemas/merchant-inbox';

export const INBOX_LIST_POLL_MS = 15_000;
export { INBOX_THREAD_POLL_MS, type MerchantInboxThreadState };

const REALTIME_FALLBACK_POLL_MS = 60_000;

export type MerchantInboxListState =
  | 'loading'
  | 'ready'
  | 'not_set_up'
  | 'signed_out'
  | 'forbidden'
  | 'unavailable';

function listStateFor(code: MerchantInboxApiErrorCode): MerchantInboxListState {
  if (code === 'inbox_unavailable' || code === 'not_found') {
    return 'not_set_up';
  }
  if (code === 'unauthorized') return 'signed_out';
  if (code === 'forbidden') return 'forbidden';
  return 'unavailable';
}

/**
 * Merchant inbox state: coordinates the conversation list, realtime wakeups,
 * fallback polling, and the selected conversation thread.
 */
export function useMerchantInbox() {
  const [conversations, setConversations] = useState<
    MerchantInboxConversation[]
  >([]);
  const [partial, setPartial] = useState(false);
  const [hasMoreConversations, setHasMoreConversations] = useState(false);
  const [listState, setListState] = useState<MerchantInboxListState>('loading');
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const selectedIdRef = useRef<number | null>(null);
  const conversationsRef = useRef<MerchantInboxConversation[]>([]);
  conversationsRef.current = conversations;
  const loadMoreRef = useRef<(() => void) | null>(null);
  const reloadListRef = useRef<(() => void) | null>(null);
  const reloadThreadRef = useRef<(() => void) | null>(null);

  const { connected: realtimeConnected } = useMerchantInboxRealtime(
    listState === 'ready',
    (signal) => {
      reloadListRef.current?.();
      if (
        signal.conversationId === undefined ||
        signal.conversationId === selectedIdRef.current
      ) {
        reloadThreadRef.current?.();
      }
    }
  );

  const thread = useMerchantInboxThread({
    selectedId,
    realtimeConnected,
    conversationsRef,
    setConversations,
    reloadThreadRef,
  });

  function selectConversation(conversationId: number | null) {
    selectedIdRef.current = conversationId;
    thread.resetSelectionFeedback();
    setSelectedId(conversationId);
  }

  useEffect(() => {
    let active = true;
    let inFlight = false;
    let lastPage = 1;
    let incompletePage = 0;
    let partialFirstPage = false;
    async function load(page = 1) {
      if (inFlight) return;
      inFlight = true;
      let result: Awaited<ReturnType<typeof fetchMerchantInboxConversations>>;
      try {
        result =
          page === 1
            ? await fetchMerchantInboxConversations()
            : await fetchMerchantInboxConversations(page);
      } finally {
        inFlight = false;
      }
      if (!active) return;
      if (result.ok) {
        // Both sources have independent page sizes. Sort the full loaded
        // union on append and keep older pages across first-page refreshes.
        if (page === 1) partialFirstPage = !!result.partial;
        if (page > 1 || lastPage > 1 || incompletePage) {
          if (page > 1) {
            incompletePage = result.partial ? page : 0;
            if (!result.partial) lastPage = Math.max(page, lastPage);
          }
          setConversations((old) => {
            const rows = new Map(old.map((row) => [row.id, row]));
            for (const row of result.conversations) {
              // Direct conversations never reopen. A stale list response must
              // not override closure observed by the selected thread.
              if (
                row.id >= 4_000_000_000_000 &&
                rows.get(row.id)?.status === 'resolved'
              )
                continue;
              rows.set(row.id, row);
            }
            return [...rows.values()].sort((a, b) =>
              (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '')
            );
          });
          if (page > 1)
            setHasMoreConversations(
              !!incompletePage || (page < 500 && result.hasMore)
            );
          setPartial(partialFirstPage || !!incompletePage);
          return;
        }
        setPartial(!!result.partial);
        setConversations((old) =>
          result.partial
            ? [
                ...result.conversations,
                ...old.filter(
                  (row) =>
                    row.id >= 4_000_000_000_000 ===
                    (result.partial === 'direct')
                ),
              ]
            : result.conversations
        );
        setHasMoreConversations(result.hasMore);
        setListState('ready');
        return;
      }
      setPartial(true);
      const next = listStateFor(result.code);
      setListState((current) =>
        current === 'ready' && next === 'unavailable' ? current : next
      );
    }
    loadMoreRef.current = () => void load(incompletePage || lastPage + 1);
    reloadListRef.current = () => void load();
    void load();
    const onVisibilityChange = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      loadMoreRef.current = null;
      reloadListRef.current = null;
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const intervalMs = realtimeConnected
      ? REALTIME_FALLBACK_POLL_MS
      : INBOX_LIST_POLL_MS;
    const timer = window.setInterval(() => {
      if (!document.hidden) reloadListRef.current?.();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [realtimeConnected]);

  return {
    conversations,
    partial,
    markDone: (id: number) => {
      setConversations((old) =>
        old.map((row) =>
          row.id === id ? { ...row, status: 'resolved', unreadCount: 0 } : row
        )
      );
      reloadListRef.current?.();
    },
    loadMore: () => loadMoreRef.current?.(),
    hasMoreConversations,
    hasOlderMessages: thread.hasOlderMessages,
    listState,
    loadEarlierMessages: thread.loadEarlierMessages,
    loadingOlderMessages: thread.loadingOlderMessages,
    messages: thread.messages,
    ownReplyId: thread.ownReplyId,
    selectConversation,
    selectedConversation:
      conversations.find((conversation) => conversation.id === selectedId) ??
      null,
    selectedId,
    sendError: thread.sendError,
    sendReply: thread.sendReply,
    sending: thread.sending,
    threadState: thread.threadState,
  };
}
