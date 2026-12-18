'use client';

import {
  createEmptyInboxWindowSnapshot,
  isInboxWindowContinuous,
  snapshotInboxWindow,
} from '@baci/shared';
import {
  type Dispatch,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  fetchMerchantInboxThread,
  type MerchantInboxApiErrorCode,
  sendMerchantInboxReply,
} from '@/lib/merchant-inbox-api';
import { markMerchantInboxRead } from '@/lib/merchant-inbox-realtime-api';
import type {
  MerchantInboxConversation,
  MerchantInboxMessage,
} from '@/schemas/merchant-inbox';
import {
  applyPolledThreadMessages,
  clearConversationUnread,
  computeThreadReadPlan,
  markDirectClosed,
  mergeMessage,
  mergeUniqueMessages,
  type PendingReply,
  reconcilePendingReplies,
} from './merchant-inbox-thread-window';

export const INBOX_THREAD_POLL_MS = 4_000;
const REALTIME_FALLBACK_POLL_MS = 60_000;

export type MerchantInboxThreadState = 'idle' | 'loading' | 'ready' | 'error';

interface UseMerchantInboxThreadOptions {
  selectedId: number | null;
  realtimeConnected: boolean;
  conversationsRef: React.RefObject<MerchantInboxConversation[]>;
  setConversations: Dispatch<SetStateAction<MerchantInboxConversation[]>>;
  reloadThreadRef: React.RefObject<(() => void) | null>;
}

/** Selected thread state: polling, pagination, read sync, and replies. */
export function useMerchantInboxThread({
  selectedId,
  realtimeConnected,
  conversationsRef,
  setConversations,
  reloadThreadRef,
}: UseMerchantInboxThreadOptions) {
  const [receipt, setReceipt] = useState<string>();
  const [messages, setMessages] = useState<MerchantInboxMessage[]>([]);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [threadState, setThreadState] =
    useState<MerchantInboxThreadState>('idle');
  const [ownReplyId, setOwnReplyId] = useState<number | null>(null);
  const [sendingIds, setSendingIds] = useState<number[]>([]);
  const [sendError, setSendError] = useState<MerchantInboxApiErrorCode | null>(
    null
  );
  const sendInFlight = useRef(new Set<number>());
  const selectedIdRef = useRef<number | null>(selectedId);
  selectedIdRef.current = selectedId;
  const fetchedWindowRef = useRef(createEmptyInboxWindowSnapshot());
  const threadEpochRef = useRef(0);
  const pendingReplies = useRef<PendingReply[]>([]);
  const nextBeforeRef = useRef<number | null>(null);
  const ownershipTokensRef = useRef(new Map<number, string>());

  function resetSelectionFeedback() {
    setReceipt(undefined);
    setSendError(null);
    setOwnReplyId(null);
  }

  useEffect(() => {
    threadEpochRef.current += 1;
    fetchedWindowRef.current = createEmptyInboxWindowSnapshot();
    setMessages([]);
    setHasOlderMessages(false);
    setLoadingOlderMessages(false);
    nextBeforeRef.current = null;
    if (selectedId === null) {
      setThreadState('idle');
      return;
    }

    let active = true;
    let lastAcknowledgedId = -1;
    let markReadInFlight = false;
    let initializedCursor = false;
    let inFlight = false;
    const conversationId = selectedId;

    setThreadState('loading');
    setSendError(null);

    async function load() {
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
      if (!result.ok) {
        setThreadState((current) => (current === 'ready' ? current : 'error'));
        return;
      }
      if (result.ownershipToken) setReceipt(result.ownershipToken);
      if (result.ownershipToken) {
        ownershipTokensRef.current.set(conversationId, result.ownershipToken);
      }
      if (
        result.conversation?.status === 'resolved' &&
        conversationId >= 4_000_000_000_000
      )
        setConversations((old) => markDirectClosed(old, conversationId));
      const pageInput = {
        messages: result.messages,
        hasOlder: Boolean(result.hasOlder),
        nextBefore: result.nextBefore ?? null,
      };
      const hasGap = !isInboxWindowContinuous(
        fetchedWindowRef.current,
        pageInput
      );
      fetchedWindowRef.current = snapshotInboxWindow(pageInput);
      if (!initializedCursor || hasGap) {
        if (conversationId >= 4_000_000_000_000 && !result.ownershipToken) {
          ownershipTokensRef.current.delete(conversationId);
          setReceipt(undefined);
        }
        initializedCursor = true;
        if (hasGap) threadEpochRef.current += 1;
        setHasOlderMessages(Boolean(result.hasOlder && result.nextBefore));
        nextBeforeRef.current = result.nextBefore ?? null;
      }
      const receiptForRead =
        result.ownershipToken ??
        (conversationId >= 4_000_000_000_000
          ? ownershipTokensRef.current.get(conversationId)
          : undefined);
      if (
        !markReadInFlight &&
        !document.hidden &&
        (conversationId < 4_000_000_000_000 || receiptForRead)
      ) {
        const plan = computeThreadReadPlan({
          conversations: conversationsRef.current,
          conversationId,
          serverConversation: result.conversation,
          messages: result.messages,
          lastAcknowledgedId,
        });
        if (plan.shouldClearLocal) {
          setConversations((prev) =>
            clearConversationUnread(prev, conversationId)
          );
        }
        if (plan.shouldMarkServer) {
          markReadInFlight = true;
          void markMerchantInboxRead(conversationId, receiptForRead).then(
            (ok) => {
              markReadInFlight = false;
              if (active && ok) {
                lastAcknowledgedId = Math.max(
                  lastAcknowledgedId,
                  plan.watermark
                );
              }
            }
          );
        }
      }

      const reconciled = reconcilePendingReplies(
        pendingReplies.current,
        conversationId,
        result.messages,
        Date.now()
      );
      pendingReplies.current = reconciled.remaining;
      setMessages((current) =>
        applyPolledThreadMessages(
          current,
          result.messages,
          reconciled.forConversation,
          reconciled.expiredIds,
          hasGap
        )
      );
      setThreadState('ready');
    }

    reloadThreadRef.current = () => void load();
    void load();
    const onVisibilityChange = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      reloadThreadRef.current = null;
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [selectedId, conversationsRef, setConversations, reloadThreadRef]);

  useEffect(() => {
    if (selectedId === null) return;
    const intervalMs = realtimeConnected
      ? REALTIME_FALLBACK_POLL_MS
      : INBOX_THREAD_POLL_MS;
    const timer = window.setInterval(() => {
      if (!document.hidden) reloadThreadRef.current?.();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [selectedId, realtimeConnected, reloadThreadRef]);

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
      )
        return;
      if (result.ok) {
        if (result.ownershipToken) {
          ownershipTokensRef.current.set(conversationId, result.ownershipToken);
          if (conversationId >= 4_000_000_000_000) {
            setReceipt(result.ownershipToken);
            reloadThreadRef.current?.();
          }
        }
        setMessages((current) => mergeUniqueMessages(current, result.messages));
        setHasOlderMessages(Boolean(result.hasOlder && result.nextBefore));
        nextBeforeRef.current = result.nextBefore ?? null;
      }
    } finally {
      setLoadingOlderMessages(false);
    }
  }

  async function sendReply(content: string): Promise<boolean> {
    const conversationId = selectedIdRef.current;
    const trimmed = content.trim();
    if (
      conversationId === null ||
      !trimmed ||
      sendInFlight.current.has(conversationId)
    )
      return false;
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
    hasOlderMessages,
    loadEarlierMessages,
    loadingOlderMessages,
    messages,
    ownReplyId,
    receipt,
    resetSelectionFeedback,
    sendError,
    sendReply,
    sending: selectedId !== null && sendingIds.includes(selectedId),
    threadState,
  };
}
