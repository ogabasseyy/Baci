import { type InfiniteData, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { reconcileUncertainReply } from '@/hooks/inbox-reply-reconcile';
import {
  inboxConversationsKey,
  inboxSearchPrefix,
  inboxThreadKey,
  inboxWaitingCountKey,
} from '@/lib/inbox-query-keys';
import { isDefinitelyNotSent, sendInboxReply } from '@/lib/merchant-inbox-api';
import { UnsentInboxReplyError } from '@/lib/unsent-inbox-reply-error';
import {
  INBOX_REPLY_MAX_LENGTH,
  type InboxMessage,
  type InboxMessageDeliveryStatus,
  type InboxThreadPage,
} from '@/schemas/merchant-inbox';
import { type OptimisticInboxMessage, useInboxOutbox } from './useInboxOutbox';

export type InboxReplyStatus =
  | 'idle'
  | 'sending'
  | 'failed' // the server refused it: safe to send again
  | 'unconfirmed'; // outcome unknown: check the thread before sending again

interface Options {
  conversationId: number;
  merchantId: string | undefined;
  /** Short-lived proof from the thread read to skip the redundant GET hop. */
  ownershipToken?: string;
  /** Reloads the thread and returns the store messages now on the server. */
  refreshThread: () => Promise<InboxMessage[]>;
}

let tempIdCounter = -1;

function createClientMessageId(): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `m_${Date.now().toString(36)}_${random}`;
}

/**
 * Optimistic reply outbox. Tapping Send immediately clears the composer and
 * appends a sending bubble so rapid replies feel instant; sends are serialized
 * per conversation to preserve message order, and failures attach inline retry
 * controls to the specific bubble without blocking new messages.
 */
export function useInboxReply({
  conversationId,
  merchantId,
  ownershipToken,
  refreshThread,
}: Options) {
  const queryClient = useQueryClient();
  const [draft, displayDraft] = useState('');
  const draftRef = useRef('');
  const setDraft = (value: string) => {
    draftRef.current = value;
    displayDraft(value);
  };
  const {
    outbox,
    messages: optimisticMessages,
    closing,
    isCurrent,
  } = useInboxOutbox(merchantId, conversationId);
  const { publish, enqueue, deliveredServerIds } = outbox;

  const text = draft.trim();
  const canSend =
    !!merchantId &&
    !closing &&
    text.length > 0 &&
    text.length <= INBOX_REPLY_MAX_LENGTH;

  const refreshLists = () => {
    void queryClient.invalidateQueries({
      queryKey: inboxConversationsKey(merchantId),
    });
    void queryClient.invalidateQueries({
      queryKey: inboxSearchPrefix(merchantId),
    });
    void queryClient.invalidateQueries({
      queryKey: inboxWaitingCountKey(merchantId),
    });
  };

  const appendToThread = (message: InboxMessage) => {
    queryClient.setQueryData<InfiniteData<InboxThreadPage, number | undefined>>(
      inboxThreadKey(merchantId, conversationId),
      (data) => {
        if (!data || data.pages.length === 0) return data;
        const [first, ...rest] = data.pages;
        if (!first || first.messages.some((m) => m.id === message.id)) {
          return data;
        }
        return {
          ...data,
          pages: [
            { ...first, messages: [...first.messages, message] },
            ...rest,
          ],
        };
      }
    );
  };

  const removeOptimistic = (clientMessageId: string) => {
    publish(
      outbox.current.filter((item) => item.clientMessageId !== clientMessageId)
    );
  };

  const updateOptimisticStatus = (
    clientMessageId: string,
    deliveryStatus: InboxMessageDeliveryStatus
  ) => {
    publish(
      outbox.current.map((item) =>
        item.clientMessageId === clientMessageId
          ? { ...item, deliveryStatus }
          : item
      )
    );
  };

  const deliver = async (
    entry: OptimisticInboxMessage,
    checkFirst: boolean
  ) => {
    if (!isCurrent()) return;
    try {
      if (checkFirst) {
        let messages: InboxMessage[];
        try {
          messages = await refreshThread();
        } catch {
          updateOptimisticStatus(entry.clientMessageId, 'unconfirmed');
          return;
        }
        if (!isCurrent()) return;
        const outcome = await reconcileUncertainReply({
          conversationId,
          target: entry,
          refreshedMessages: messages,
          cachedThread: queryClient.getQueryData<
            InfiniteData<InboxThreadPage, number | undefined>
          >(inboxThreadKey(merchantId, conversationId)),
          deliveredServerIds,
          ownershipToken,
        });
        if (!isCurrent()) return;
        if (outcome.status === 'delivered') {
          deliveredServerIds.add(`${conversationId}:${outcome.matchedId}`);
          removeOptimistic(entry.clientMessageId);
          refreshLists();
          return;
        }
        if (outcome.status === 'incomplete') {
          updateOptimisticStatus(entry.clientMessageId, 'unconfirmed');
          return;
        }
      }

      const message = await sendInboxReply(
        conversationId,
        entry.text,
        merchantId,
        {
          clientMessageId: entry.clientMessageId,
          ...(ownershipToken ? { ownershipToken } : {}),
        }
      );
      if (!isCurrent()) return;
      deliveredServerIds.add(`${conversationId}:${message.id}`);
      appendToThread(message);
      removeOptimistic(entry.clientMessageId);
      refreshLists();
    } catch (error) {
      updateOptimisticStatus(
        entry.clientMessageId,
        isDefinitelyNotSent(error) ? 'failed' : 'unconfirmed'
      );
    }
  };

  const send = (currentLatestId: number): Promise<void> => {
    const body = draftRef.current.trim();
    if (
      !merchantId ||
      !isCurrent() ||
      !body ||
      body.length > INBOX_REPLY_MAX_LENGTH ||
      outbox.closing
    )
      return Promise.resolve();
    const entry: OptimisticInboxMessage = {
      id: tempIdCounter--,
      clientMessageId: createClientMessageId(),
      sender: 'store',
      kind: 'text',
      text: body,
      createdAt: new Date().toISOString(),
      deliveryStatus: 'sending',
      lastKnownId: currentLatestId,
    };
    setDraft('');
    publish([...outbox.current, entry]);
    return enqueue(() => deliver(entry, false));
  };

  const retryMessage = (clientMessageId: string): Promise<void> => {
    const target = outbox.current.find(
      (item) => item.clientMessageId === clientMessageId
    );
    if (outbox.closing || !target || target.deliveryStatus === 'sending') {
      return Promise.resolve();
    }
    const checkFirst = target.deliveryStatus === 'unconfirmed';
    updateOptimisticStatus(clientMessageId, 'sending');
    return enqueue(() => deliver(target, checkFirst));
  };

  const dismissMessage = (clientMessageId: string) => {
    removeOptimistic(clientMessageId);
  };

  // Done is a barrier on the same queue as Send. A refused or uncertain
  // reply stays available for reconciliation instead of closing over it.
  const closeAfterReplies = async (close: () => Promise<unknown>) => {
    if (outbox.closing) throw new Error('Already closing');
    outbox.setClosing(true);
    try {
      await outbox.drain();
      if (!isCurrent()) throw new UnsentInboxReplyError();
      if (outbox.current.length) {
        const cached = queryClient.getQueryData<InfiniteData<InboxThreadPage>>(
          inboxThreadKey(merchantId, conversationId)
        );
        const confirmed = new Set(
          cached?.pages.flatMap((page) =>
            page.messages
              .filter((message) => message.sender === 'store')
              .map((message) => message.clientMessageId)
          )
        );
        if (
          outbox.current.some((item) => !confirmed.has(item.clientMessageId))
        ) {
          throw new UnsentInboxReplyError();
        }
        publish([]);
      }
      return await close();
    } finally {
      outbox.setClosing(false);
    }
  };

  const status: InboxReplyStatus = optimisticMessages.some(
    (m) => m.deliveryStatus === 'sending'
  )
    ? 'sending'
    : optimisticMessages.some((m) => m.deliveryStatus === 'unconfirmed')
      ? 'unconfirmed'
      : optimisticMessages.some((m) => m.deliveryStatus === 'failed')
        ? 'failed'
        : 'idle';

  return {
    canSend,
    closeAfterReplies,
    closing,
    dismissMessage,
    draft,
    optimisticMessages,
    retryMessage,
    send,
    setDraft,
    status,
  };
}
