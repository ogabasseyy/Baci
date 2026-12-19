import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import type {
  InboxMessage,
  InboxMessageDeliveryStatus,
} from '@/schemas/merchant-inbox';
export interface OptimisticInboxMessage extends InboxMessage {
  clientMessageId: string;
  deliveryStatus: InboxMessageDeliveryStatus;
  lastKnownId: number;
}

function createOutbox() {
  const listeners = new Set<() => void>();
  let tail: Promise<void> = Promise.resolve();
  let snapshot: { messages: OptimisticInboxMessage[]; closing: boolean } = {
    messages: [],
    closing: false,
  };
  const publish = (value: typeof snapshot) => {
    snapshot = value;
    for (const notify of listeners) notify();
  };
  return {
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    getSnapshot: () => snapshot,
    get current() {
      return snapshot.messages;
    },
    get closing() {
      return snapshot.closing;
    },
    setClosing: (closing: boolean) => publish({ ...snapshot, closing }),
    publish: (messages: OptimisticInboxMessage[]) =>
      publish({ ...snapshot, messages }),
    deliveredServerIds: new Set<string>(),
    enqueue(task: () => Promise<void>) {
      const run = tail.then(task);
      tail = run.catch(() => undefined);
      return run;
    },
    drain: () => tail,
  };
}

// A single in-memory queue owns each conversation across screen remounts.
// The admin QueryClient is cleared on identity changes. Never persist
// unsent text or let a late completion repopulate the next user's cache.
export function useInboxOutbox(
  merchantId: string | undefined,
  conversationId: number
) {
  const client = useQueryClient();
  const queryKey = ['inbox-outbox', merchantId, conversationId] as const;
  const { data: outbox } = useQuery({
    queryKey,
    enabled: false,
    queryFn: createOutbox,
    initialData: createOutbox,
    staleTime: Number.POSITIVE_INFINITY,
    meta: { persist: false },
  });
  const state = useSyncExternalStore(
    outbox.subscribe,
    outbox.getSnapshot,
    outbox.getSnapshot
  );
  return {
    outbox,
    ...state,
    isCurrent: () => client.getQueryData(queryKey) === outbox,
  };
}

export class UnsentInboxReplyError extends Error {}
