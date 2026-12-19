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
  UnsentInboxReplyError,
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
  const [draft, displayDraft] = useState('');
  const draftRef = useRef('');
  const setDraft = (value: string) => {
    draftRef.current = value;
    displayDraft(value);
  };
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const [optimisticMessages, setOptimisticMessages] = useState<
    OptimisticInboxMessage[]
  >([]);
  const queueTail = useRef<Promise<unknown>>(Promise.resolve());
  // Tap handlers and the delivery queue must see the same outbox even
  // between renders. Only publish new immutable snapshots to the screen.
  const outbox = useRef<OptimisticInboxMessage[]>([]);
  const publish = (messages: OptimisticInboxMessage[]) => {
    outbox.current = messages;
    setOptimisticMessages(messages);
  };
  const deliveredServerIdsRef = useRef(new Set<string>());

  const text = draft.trim();
  const canSend =
    !closing && text.length > 0 && text.length <= INBOX_REPLY_MAX_LENGTH;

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
          ownershipToken,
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
        merchantId,
        {
          clientMessageId: entry.clientMessageId,
          ...(ownershipToken ? { ownershipToken } : {}),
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
    const body = draftRef.current.trim();
    if (!body || body.length > INBOX_REPLY_MAX_LENGTH || closingRef.current)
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
    if (closingRef.current || !target || target.deliveryStatus === 'sending') {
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
    if (closingRef.current) throw new Error('Already closing');
    closingRef.current = true;
    setClosing(true);
    try {
      await queueTail.current;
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
      }
      return await close();
    } finally {
      closingRef.current = false;
      setClosing(false);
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
