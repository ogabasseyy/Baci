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
import { markDirectClosed } from './merchant-inbox-thread-window';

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
    if (selectedIdRef.current === conversationId) return;
    selectedIdRef.current = conversationId;
    thread.resetSelectionFeedback();
    setSelectedId(conversationId);
  }

  useEffect(() => {
    let active = true;
    let inFlight = false;
    const pageIds = new Map<number, number[]>();
    let lastPage = 1;
    const incompletePages = new Set<number>();
    let canAdvance = false;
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
        else if (result.partial) incompletePages.add(page);
        else incompletePages.delete(page);
        if (page >= lastPage) {
          lastPage = page;
          canAdvance = page < 500 && result.hasMore;
        }
        // The latest successful source page replaces its old membership.
        // During a partial outage retain only the unavailable source's rows.
        const missingIds = result.partial
          ? (pageIds.get(page) ?? []).filter(
              (id) => id >= 4_000_000_000_000 === (result.partial === 'direct')
            )
          : [];
        pageIds.set(page, [
          ...missingIds,
          ...result.conversations.map((row) => row.id),
        ]);
        const visible = new Set(Array.from(pageIds.values()).flat());
        const selected = selectedIdRef.current;
        if (selected !== null && selected >= 4_000_000_000_000)
          visible.add(selected);
        setConversations((old) => {
          const rows = new Map(
            old.filter((row) => visible.has(row.id)).map((row) => [row.id, row])
          );
          for (const row of result.conversations) {
            if (
              row.id >= 4_000_000_000_000 &&
              row.status !== 'resolved' &&
              rows.get(row.id)?.status === 'resolved'
            )
              continue;
            rows.set(row.id, row);
          }
          return [...rows.values()].sort((a, b) =>
            (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '')
          );
        });
        setPartial(partialFirstPage || incompletePages.size > 0);
        setHasMoreConversations(canAdvance || incompletePages.size > 0);
        setListState('ready');
        return;
      }
      if (page === 1) partialFirstPage = true;
      else if (page <= lastPage) incompletePages.add(page);
      setPartial(true);
      const next = listStateFor(result.code);
      setListState((current) =>
        current === 'ready' && next === 'unavailable' ? current : next
      );
    }
    function retryIncomplete() {
      const page = incompletePages.values().next().value;
      if (page !== undefined) void load(page);
    }
    loadMoreRef.current = () =>
      canAdvance ? void load(lastPage + 1) : retryIncomplete();
    // Refresh the newest rows plus one older page per cycle. Resolving
    // a thread on another device does not change its sort timestamp.
    let refreshPage = 2;
    reloadListRef.current = () => {
      if (inFlight) return;
      void load().then(() => {
        if (!active || lastPage < 2 || inFlight) return;
        const page = refreshPage;
        refreshPage = page >= lastPage ? 2 : page + 1;
        void load(page);
      });
    };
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
      setConversations((old) => markDirectClosed(old, id));
      reloadListRef.current?.();
    },
    loadMore: () => loadMoreRef.current?.(),
    hasMoreConversations,
    hasOlderMessages: thread.hasOlderMessages,
    listState,
    loadEarlierMessages: thread.loadEarlierMessages,
    loadingOlderMessages: thread.loadingOlderMessages,
    messages: thread.messages,
    receipt: thread.receipt,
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
