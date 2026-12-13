'use client';

import { useEffect, useRef, useState } from 'react';
import { useMerchantInboxRealtime } from '@/hooks/use-merchant-inbox-realtime';
import { compareMerchantInboxMessages } from '@/lib/chatwoot/merchant-inbox-projection';
import {
  fetchMerchantInboxConversations,
  fetchMerchantInboxThread,
  type MerchantInboxApiErrorCode,
  sendMerchantInboxReply,
} from '@/lib/merchant-inbox-api';
import { markMerchantInboxRead } from '@/lib/merchant-inbox-realtime-api';
import type {
  MerchantInboxConversation,
  MerchantInboxMessage,
} from '@/schemas/merchant-inbox';

export const INBOX_LIST_POLL_MS = 15_000;
export const INBOX_THREAD_POLL_MS = 4_000;
const REALTIME_FALLBACK_POLL_MS = 60_000;

export type MerchantInboxListState =
  | 'loading'
  | 'ready'
  | 'not_set_up'
  | 'signed_out'
  | 'forbidden'
  | 'unavailable';

export type MerchantInboxThreadState = 'idle' | 'loading' | 'ready' | 'error';

function listStateFor(code: MerchantInboxApiErrorCode): MerchantInboxListState {
  if (code === 'inbox_unavailable' || code === 'not_found') {
    return 'not_set_up';
  }
  if (code === 'unauthorized') return 'signed_out';
  if (code === 'forbidden') return 'forbidden';
  return 'unavailable';
}

function mergeMessage(
  messages: MerchantInboxMessage[],
  message: MerchantInboxMessage
): MerchantInboxMessage[] {
  return messages.some((existing) => existing.id === message.id)
    ? messages
    : [...messages, message].sort(compareMerchantInboxMessages);
}

/** How long an accepted reply is kept on screen while a poll omits it. */
const PENDING_REPLY_TTL_MS = 60_000;

type PendingReply = {
  conversationId: number;
  message: MerchantInboxMessage;
  sentAt: number;
};

/**
 * Applies a polled page without dropping a reply this tab just sent. Replies
 * accepted by the server are tracked explicitly until a poll returns them,
 * so one still missing is kept even when the poll already holds a newer
 * customer message.
 */
function mergeUniqueMessages(
  existing: MerchantInboxMessage[],
  incoming: MerchantInboxMessage[]
): MerchantInboxMessage[] {
  const byId = new Map<number, MerchantInboxMessage>();
  for (const item of existing) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()].sort(compareMerchantInboxMessages);
}

function hasNonOverlappingMessageGap(
  existing: MerchantInboxMessage[],
  fresh: MerchantInboxMessage[],
  freshHasOlder: boolean
): boolean {
  if (existing.length === 0 || !freshHasOlder || fresh.length === 0) {
    return false;
  }
  const freshIds = new Set(fresh.map((m) => m.id));
  if (existing.some((m) => freshIds.has(m.id))) return false;
  const prevMaxId = existing.reduce((max, m) => Math.max(max, m.id), 0);
  const freshMinId = fresh.reduce(
    (min, m) => Math.min(min, m.id),
    Number.POSITIVE_INFINITY
  );
  return freshMinId > prevMaxId + 1;
}

/** Refreshes at once when the tab becomes visible again. */
function listenVisibleRefresh(load: () => void): () => void {
  const onVisibilityChange = () => {
    if (!document.hidden) load();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

/**
 * Merchant inbox state: polls the conversation list and the open thread while
 * the tab is visible. Polling is the only transport in this first release, so
 * a transient failure keeps what is already on screen instead of blanking it.
 */
export function useMerchantInbox() {
  const [conversations, setConversations] = useState<
    MerchantInboxConversation[]
  >([]);
  const [hasMoreConversations, setHasMoreConversations] = useState(false);
  const [listState, setListState] = useState<MerchantInboxListState>('loading');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [messages, setMessages] = useState<MerchantInboxMessage[]>([]);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [threadState, setThreadState] =
    useState<MerchantInboxThreadState>('idle');
  // Id of the reply this browser just had accepted: only it may pull the
  // thread to the bottom (see ConversationThread).
  const [ownReplyId, setOwnReplyId] = useState<number | null>(null);
  const [sendingIds, setSendingIds] = useState<number[]>([]);
  const [sendError, setSendError] = useState<MerchantInboxApiErrorCode | null>(
    null
  );
  // Synchronous guards: state read inside an async handler can be stale.
  // In-flight sends are tracked per conversation, so one slow reply neither
  // blocks nor shows as "sending" in another conversation.
  const sendInFlight = useRef(new Set<number>());
  const selectedIdRef = useRef<number | null>(null);
  const conversationsRef = useRef<MerchantInboxConversation[]>([]);
  conversationsRef.current = conversations;
  const messagesRef = useRef<MerchantInboxMessage[]>([]);
  messagesRef.current = messages;
  const threadEpochRef = useRef(0);
  const pendingReplies = useRef<PendingReply[]>([]);
  const nextBeforeRef = useRef<number | null>(null);
  const ownershipTokensRef = useRef(new Map<number, string>());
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

  function selectConversation(conversationId: number | null) {
    selectedIdRef.current = conversationId;
    // Cleared together with the selection, so an error from the previous
    // conversation never renders in the next one.
    setSendError(null);
    setOwnReplyId(null);
    setSelectedId(conversationId);
  }

  useEffect(() => {
    let active = true;
    let inFlight = false;
    async function load() {
      // One request at a time: a tick that finds a request still running is
      // skipped, so a slow response is applied instead of being discarded
      // by a newer, equally slow one.
      if (inFlight) return;
      inFlight = true;
      let result: Awaited<ReturnType<typeof fetchMerchantInboxConversations>>;
      try {
        result = await fetchMerchantInboxConversations();
      } finally {
        inFlight = false;
      }
      if (!active) return;
      if (result.ok) {
        setConversations(result.conversations);
        setHasMoreConversations(result.hasMore);
        setListState('ready');
        return;
      }
      const next = listStateFor(result.code);
      setListState((current) =>
        current === 'ready' && next === 'unavailable' ? current : next
      );
    }
    reloadListRef.current = () => void load();
    void load();
    const stopVisibility = listenVisibleRefresh(() => void load());
    return () => {
      active = false;
      reloadListRef.current = null;
      stopVisibility();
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

  useEffect(() => {
    threadEpochRef.current += 1;
    if (selectedId === null) {
      messagesRef.current = [];
      setMessages([]);
      setHasOlderMessages(false);
      setLoadingOlderMessages(false);
      nextBeforeRef.current = null;
      setThreadState('idle');
      return;
    }
    let active = true;
    let markedRead = false;
    let initializedCursor = false;
    const conversationId = selectedId;
    messagesRef.current = [];
    setMessages([]);
    setHasOlderMessages(false);
    setLoadingOlderMessages(false);
    nextBeforeRef.current = null;
    setThreadState('loading');
    setSendError(null);
    let inFlight = false;
    async function load() {
      // Same single-flight rule as the list; `active` still drops a response
      // that arrives after the merchant opened another conversation.
      if (inFlight) return;
      inFlight = true;
      let result: Awaited<ReturnType<typeof fetchMerchantInboxThread>>;
      try {
        const ownershipToken = ownershipTokensRef.current.get(conversationId);
        result = ownershipToken
          ? await fetchMerchantInboxThread(conversationId, { ownershipToken })
          : await fetchMerchantInboxThread(conversationId);
      } finally {
        inFlight = false;
      }
      if (!active) return;
      if (result.ok) {
        if (result.ownershipToken) {
          ownershipTokensRef.current.set(conversationId, result.ownershipToken);
        }
        const hasGap = hasNonOverlappingMessageGap(
          messagesRef.current,
          result.messages,
          Boolean(result.hasOlder)
        );
        if (!initializedCursor || hasGap) {
          initializedCursor = true;
          if (hasGap) {
            threadEpochRef.current += 1;
          }
          setHasOlderMessages(Boolean(result.hasOlder && result.nextBefore));
          nextBeforeRef.current = result.nextBefore ?? null;
        }
        if (!markedRead) {
          markedRead = true;
          const listUnread =
            conversationsRef.current.find((c) => c.id === conversationId)
              ?.unreadCount ?? 0;
          const serverUnread = result.conversation?.unreadCount;
          if (listUnread > 0 || (serverUnread ?? 0) > 0) {
            setConversations((prev) =>
              prev.map((c) =>
                c.id === conversationId ? { ...c, unreadCount: 0 } : c
              )
            );
          }
          if ((serverUnread ?? listUnread) > 0) {
            void markMerchantInboxRead(conversationId, result.ownershipToken);
          }
        }
        const polledIds = new Set(result.messages.map((message) => message.id));
        const now = Date.now();
        // Stop tracking this conversation's replies once the server returns
        // them, and any reply after a bound. Other conversations' pending
        // replies are kept, so switching away and back cannot drop one.
        pendingReplies.current = pendingReplies.current.filter(
          (pending) =>
            now - pending.sentAt < PENDING_REPLY_TTL_MS &&
            (pending.conversationId !== conversationId ||
              !polledIds.has(pending.message.id))
        );
        const pendingForChat = pendingReplies.current
          .filter((pending) => pending.conversationId === conversationId)
          .map((pending) => pending.message);
        if (hasGap) {
          const resetMessages = mergeUniqueMessages(
            [],
            [...result.messages, ...pendingForChat]
          );
          messagesRef.current = resetMessages;
          setMessages(resetMessages);
        } else {
          setMessages((current) => {
            const merged = mergeUniqueMessages(current, [
              ...result.messages,
              ...pendingForChat,
            ]);
            messagesRef.current = merged;
            return merged;
          });
        }
        setThreadState('ready');
        return;
      }
      setThreadState((current) => (current === 'ready' ? current : 'error'));
    }
    reloadThreadRef.current = () => void load();
    void load();
    const stopVisibility = listenVisibleRefresh(() => void load());
    return () => {
      active = false;
      reloadThreadRef.current = null;
      stopVisibility();
    };
  }, [selectedId]);

  useEffect(() => {
    if (selectedId === null) return;
    const intervalMs = realtimeConnected
      ? REALTIME_FALLBACK_POLL_MS
      : INBOX_THREAD_POLL_MS;
    const timer = window.setInterval(() => {
      if (!document.hidden) reloadThreadRef.current?.();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [selectedId, realtimeConnected]);

  async function loadEarlierMessages() {
    const conversationId = selectedIdRef.current;
    const before = nextBeforeRef.current;
    const epoch = threadEpochRef.current;
    if (conversationId === null || before === null || loadingOlderMessages) {
      return;
    }
    setLoadingOlderMessages(true);
    try {
      const ownershipToken = ownershipTokensRef.current.get(conversationId);
      const result = await fetchMerchantInboxThread(conversationId, {
        before,
        ...(ownershipToken ? { ownershipToken } : {}),
      });
      if (
        selectedIdRef.current !== conversationId ||
        threadEpochRef.current !== epoch
      ) {
        return;
      }
      if (result.ok) {
        if (result.ownershipToken) {
          ownershipTokensRef.current.set(conversationId, result.ownershipToken);
        }
        setMessages((current) => {
          const merged = mergeUniqueMessages(current, result.messages);
          messagesRef.current = merged;
          return merged;
        });
        setHasOlderMessages(Boolean(result.hasOlder));
        nextBeforeRef.current = result.nextBefore ?? null;
      }
    } finally {
      setLoadingOlderMessages(false);
    }
  }

  /** Resolves true when the reply was accepted, so the composer can clear. */
  async function sendReply(content: string): Promise<boolean> {
    const conversationId = selectedIdRef.current;
    const trimmed = content.trim();
    if (
      conversationId === null ||
      !trimmed ||
      sendInFlight.current.has(conversationId)
    ) {
      return false;
    }
    sendInFlight.current.add(conversationId);
    setSendingIds((current) => [...current, conversationId]);
    setSendError(null);
    const ownershipToken = ownershipTokensRef.current.get(conversationId);
    const result = ownershipToken
      ? await sendMerchantInboxReply(conversationId, trimmed, {
          ownershipToken,
        })
      : await sendMerchantInboxReply(conversationId, trimmed);
    sendInFlight.current.delete(conversationId);
    setSendingIds((current) => current.filter((id) => id !== conversationId));
    // The merchant may have opened another conversation while this was in
    // flight: never show this reply, or its error, in a different thread.
    const stillOpen = selectedIdRef.current === conversationId;
    if (!result.ok) {
      if (stillOpen) setSendError(result.code);
      return false;
    }
    pendingReplies.current.push({
      conversationId,
      message: result.message,
      sentAt: Date.now(),
    });
    if (stillOpen) {
      setMessages((current) => mergeMessage(current, result.message));
      setOwnReplyId(result.message.id);
    }
    return true;
  }

  return {
    conversations,
    hasMoreConversations,
    hasOlderMessages,
    listState,
    loadEarlierMessages,
    loadingOlderMessages,
    messages,
    ownReplyId,
    selectConversation,
    selectedConversation:
      conversations.find((conversation) => conversation.id === selectedId) ??
      null,
    selectedId,
    sendError,
    sendReply,
    sending: selectedId !== null && sendingIds.includes(selectedId),
    threadState,
  };
}
