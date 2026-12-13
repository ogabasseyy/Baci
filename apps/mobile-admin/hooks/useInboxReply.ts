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
import {
  INBOX_REPLY_MAX_LENGTH,
  type InboxMessage,
  type InboxMessageDeliveryStatus,
  type InboxThreadPage,
} from '@/schemas/merchant-inbox';

export type InboxReplyStatus =
  | 'idle'
  | 'sending'
  | 'failed' // the server refused it: safe to send again
  | 'unconfirmed'; // outcome unknown: check the thread before sending again

export interface OptimisticInboxMessage extends InboxMessage {
  clientMessageId: string;
  deliveryStatus: InboxMessageDeliveryStatus;
  lastKnownId: number;
}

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
  const [draft, setDraft] = useState('');
  const [optimisticMessages, setOptimisticMessages] = useState<
    OptimisticInboxMessage[]
  >([]);
  const queueTail = useRef<Promise<unknown>>(Promise.resolve());
  const ownershipRef = useRef(ownershipToken);
  ownershipRef.current = ownershipToken;
  const deliveredServerIdsRef = useRef(new Set<string>());

  const text = draft.trim();
  const canSend = text.length > 0 && text.length <= INBOX_REPLY_MAX_LENGTH;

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
    setOptimisticMessages((prev) =>
      prev.filter((item) => item.clientMessageId !== clientMessageId)
    );
  };

  const updateOptimisticStatus = (
    clientMessageId: string,
    deliveryStatus: InboxMessageDeliveryStatus
  ) => {
    setOptimisticMessages((prev) =>
      prev.map((item) =>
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
    try {
      if (checkFirst) {
        let messages: InboxMessage[];
        try {
          messages = await refreshThread();
        } catch {
          updateOptimisticStatus(entry.clientMessageId, 'unconfirmed');
          return;
        }
        const outcome = await reconcileUncertainReply({
          conversationId,
          target: entry,
          refreshedMessages: messages,
          cachedThread: queryClient.getQueryData<
            InfiniteData<InboxThreadPage, number | undefined>
          >(inboxThreadKey(merchantId, conversationId)),
          deliveredServerIds: deliveredServerIdsRef.current,
          ownershipToken: ownershipRef.current,
        });
        if (outcome.status === 'delivered') {
          deliveredServerIdsRef.current.add(
            `${conversationId}:${outcome.matchedId}`
          );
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
        undefined,
        {
          clientMessageId: entry.clientMessageId,
          ...(ownershipRef.current
            ? { ownershipToken: ownershipRef.current }
            : {}),
        }
      );
      deliveredServerIdsRef.current.add(`${conversationId}:${message.id}`);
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

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const run = queueTail.current.catch(() => undefined).then(task);
    queueTail.current = run;
    return run;
  };

  const send = (currentLatestId: number): Promise<void> => {
    if (!canSend) return Promise.resolve();
    const body = text;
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
    setOptimisticMessages((prev) => [...prev, entry]);
    return enqueue(() => deliver(entry, false));
  };

  const retryMessage = (clientMessageId: string): Promise<void> => {
    const target = optimisticMessages.find(
      (item) => item.clientMessageId === clientMessageId
    );
    if (!target || target.deliveryStatus === 'sending') {
      return Promise.resolve();
    }
    const checkFirst = target.deliveryStatus === 'unconfirmed';
    updateOptimisticStatus(clientMessageId, 'sending');
    return enqueue(() => deliver(target, checkFirst));
  };

  const dismissMessage = (clientMessageId: string) => {
    removeOptimistic(clientMessageId);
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
    dismissMessage,
    draft,
    optimisticMessages,
    retryMessage,
    send,
    setDraft,
    status,
  };
}
