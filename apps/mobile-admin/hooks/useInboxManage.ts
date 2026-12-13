import {
  type InfiniteData,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { useRef } from 'react';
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

/**
 * Done, follow-up, priority and tags for one chat. Optimistically updates the
 * thread cache so pills respond immediately while keeping mutations serialized
 * (the server replaces a chat's whole label list).
 */
export function useInboxManage({
  conversationId,
  merchantId,
}: {
  conversationId: number;
  merchantId: string | undefined;
}) {
  const queryClient = useQueryClient();
  const tail = useRef<Promise<unknown>>(Promise.resolve());

  const mutation = useMutation({
    mutationFn: (update: InboxUpdate) =>
      updateInboxConversation(conversationId, update),
    onMutate: (change) => {
      const key = inboxThreadKey(merchantId, conversationId);
      const previous =
        queryClient.getQueryData<
          InfiniteData<InboxThreadPage, number | undefined>
        >(key);
      if (previous?.pages[0]) {
        const [first, ...rest] = previous.pages;
        queryClient.setQueryData<
          InfiniteData<InboxThreadPage, number | undefined>
        >(key, {
          ...previous,
          pages: [
            {
              ...first,
              conversation: applyOptimisticUpdate(first.conversation, change),
            },
            ...rest,
          ],
        });
      }
      return { previous };
    },
    onError: (_error, _change, context) => {
      if (context?.previous) {
        queryClient.setQueryData(
          inboxThreadKey(merchantId, conversationId),
          context.previous
        );
      }
    },
    onSettled: async () => {
      await Promise.all([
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
      .then(() => mutation.mutateAsync(change));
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
