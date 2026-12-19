import {
  type InfiniteData,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { useLayoutEffect, useRef } from 'react';
import {
  inboxConversationsKey,
  inboxSearchPrefix,
  inboxThreadKey,
  inboxWaitingCountKey,
} from '@/lib/inbox-query-keys';
import { updateInboxConversation } from '@/lib/merchant-inbox-api';
import type {
  InboxConversation,
  InboxThreadPage,
  InboxUpdate,
} from '@/schemas/merchant-inbox';

function applyOptimisticUpdate(
  current: InboxConversation,
  change: InboxUpdate
): InboxConversation {
  const nextTags = new Set(current.tags ?? []);
  for (const tag of change.addTags ?? []) {
    nextTags.add(tag.trim().toLowerCase().replace(/\s+/g, '-'));
  }
  for (const tag of change.removeTags ?? []) {
    nextTags.delete(tag);
  }
  return {
    ...current,
    ...(change.status !== undefined ? { status: change.status } : {}),
    ...(change.priority !== undefined ? { priority: change.priority } : {}),
    ...(change.followUpAt !== undefined
      ? {
          followUp: change.followUpAt !== null,
          snoozedUntil: change.followUpAt,
          status: change.followUpAt !== null ? 'snoozed' : 'open',
        }
      : {}),
    ...(change.addTags || change.removeTags ? { tags: [...nextTags] } : {}),
  };
}

function rollbackOptimisticUpdate(
  current: InboxConversation,
  previous: InboxConversation,
  change: InboxUpdate
): InboxConversation {
  return {
    ...current,
    ...(change.status !== undefined ? { status: previous.status } : {}),
    ...(change.priority !== undefined ? { priority: previous.priority } : {}),
    ...(change.followUpAt !== undefined
      ? {
          followUp: previous.followUp,
          snoozedUntil: previous.snoozedUntil,
          status: previous.status,
        }
      : {}),
    ...(change.addTags || change.removeTags ? { tags: previous.tags } : {}),
  };
}

/**
 * Done, follow-up, priority and tags for one chat. Optimistically updates the
 * thread cache so pills respond immediately while keeping mutations serialized
 * (the server replaces a chat's whole label list).
 */
export function useInboxManage({
  ownershipToken,
  conversationId,
  merchantId,
}: {
  ownershipToken?: string;
  conversationId: number;
  merchantId: string | undefined;
}) {
  const queryClient = useQueryClient();
  const tail = useRef<Promise<unknown>>(Promise.resolve());

  // ThreadSession is keyed by store and conversation. Never run an action
  // left waiting on a reply after that session has been replaced.
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const assertActive = () => {
    if (!active.current) throw new Error('The conversation has changed.');
  };

  const mutation = useMutation({
    mutationFn: ({
      change,
      receipt,
    }: {
      change: InboxUpdate;
      receipt?: string;
    }) => {
      assertActive();
      return conversationId >= 4_000_000_000_000
        ? updateInboxConversation(conversationId, change, receipt)
        : updateInboxConversation(conversationId, change);
    },
    onMutate: async ({ change }) => {
      assertActive();
      const key = inboxThreadKey(merchantId, conversationId);
      await queryClient.cancelQueries({ queryKey: key });
      assertActive();
      let previousConversation: InboxConversation | undefined;
      queryClient.setQueryData<
        InfiniteData<InboxThreadPage, number | undefined>
      >(key, (current) => {
        if (!current?.pages[0]) return current;
        const [first, ...rest] = current.pages;
        previousConversation = first.conversation;
        return {
          ...current,
          pages: [
            {
              ...first,
              conversation: applyOptimisticUpdate(first.conversation, change),
            },
            ...rest,
          ],
        };
      });
      return { previousConversation };
    },
    onError: (_error, { change }, context) => {
      const previous = context?.previousConversation;
      if (!previous) return;
      queryClient.setQueryData<
        InfiniteData<InboxThreadPage, number | undefined>
      >(inboxThreadKey(merchantId, conversationId), (current) => {
        if (!current?.pages[0]) return current;
        const [first, ...rest] = current.pages;
        return {
          ...current,
          pages: [
            {
              ...first,
              conversation: rollbackOptimisticUpdate(
                first.conversation,
                previous,
                change
              ),
            },
            ...rest,
          ],
        };
      });
    },
    onSettled: () => {
      // Only the mutation determines success. Stale lists refresh independently
      // and cannot delay navigation or turn a committed change into a failure.
      void Promise.allSettled([
        queryClient.invalidateQueries({
          queryKey: inboxConversationsKey(merchantId),
        }),
        queryClient.invalidateQueries({
          queryKey: inboxThreadKey(merchantId, conversationId),
        }),
        queryClient.invalidateQueries({
          queryKey: inboxSearchPrefix(merchantId),
        }),
        queryClient.invalidateQueries({
          queryKey: inboxWaitingCountKey(merchantId),
        }),
      ]);
    },
  });

  const update = (change: InboxUpdate) => {
    const run = tail.current
      .catch(() => undefined)
      .then(() => {
        assertActive();
        return mutation.mutateAsync({ change, receipt: ownershipToken });
      });
    tail.current = run;
    return run;
  };

  return {
    update,
    isUpdating: mutation.isPending,
    hasError: mutation.isError,
    reset: mutation.reset,
  };
}
