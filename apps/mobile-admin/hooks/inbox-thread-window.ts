import {
  createEmptyInboxWindowSnapshot,
  type InboxWindowSnapshot,
  isInboxWindowContinuous,
  snapshotInboxWindow,
} from '@baci/shared';
import type { InfiniteData } from '@tanstack/react-query';
import { sortInboxMessages } from '@/lib/merchant-inbox-format';
import type {
  InboxConversationsPage,
  InboxMessage,
  InboxThreadPage,
} from '@/schemas/merchant-inbox';

export interface SerializedInboxWindow {
  ids: number[];
  maxId: number;
  nextBefore: number | null;
  initialized: boolean;
}

/**
 * Cached page-0 shape carrying the plain-data server window snapshot through
 * TanStack Query structural sharing, local reply appends, and remounts.
 */
export interface CachedInboxThreadPage extends InboxThreadPage {
  serverWindow?: SerializedInboxWindow;
}

export function serializeServerWindow(
  page: InboxThreadPage
): SerializedInboxWindow {
  const snap = snapshotInboxWindow(page);
  return {
    ids: [...snap.ids],
    maxId: snap.maxId,
    nextBefore: snap.nextBefore,
    initialized: snap.initialized,
  };
}

export function readServerWindowSnapshot(
  page: CachedInboxThreadPage | undefined
): InboxWindowSnapshot {
  const raw = page?.serverWindow;
  if (!raw?.initialized) {
    return createEmptyInboxWindowSnapshot();
  }
  return {
    ids: new Set(raw.ids),
    maxId: raw.maxId,
    nextBefore: raw.nextBefore,
    initialized: true,
  };
}

function mergeMessagesById(
  existing: InboxMessage[],
  incoming: InboxMessage[]
): InboxMessage[] {
  const byId = new Map<number, InboxMessage>();
  for (const item of existing) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return sortInboxMessages([...byId.values()]);
}

export function mergeRefreshedFirstPage(
  current: InfiniteData<CachedInboxThreadPage, number | undefined> | undefined,
  fresh: InboxThreadPage,
  fetchedWindow?: InboxWindowSnapshot
): InfiniteData<CachedInboxThreadPage, number | undefined> {
  const freshWindow = serializeServerWindow(fresh);
  const freshWithWindow: CachedInboxThreadPage = {
    ...fresh,
    serverWindow: freshWindow,
  };
  if (!current || current.pages.length === 0) {
    return { pages: [freshWithWindow], pageParams: [undefined] };
  }
  const [prevFirst, ...olderPages] = current.pages;
  if (!prevFirst) {
    return { ...current, pages: [freshWithWindow, ...olderPages] };
  }

  const baseline = fetchedWindow ?? readServerWindowSnapshot(prevFirst);
  if (!baseline.initialized || !isInboxWindowContinuous(baseline, fresh)) {
    const freshMaxId = fresh.messages.reduce(
      (max, m) => Math.max(max, m.id),
      0
    );
    const localNewer =
      freshMaxId > 0
        ? prevFirst.messages.filter(
            (m) => !baseline.ids.has(m.id) && m.id > freshMaxId
          )
        : [];
    const resetFirst: CachedInboxThreadPage =
      localNewer.length > 0
        ? {
            ...freshWithWindow,
            messages: mergeMessagesById(localNewer, fresh.messages),
          }
        : freshWithWindow;
    return { pages: [resetFirst], pageParams: [undefined] };
  }

  const mergedFirst: CachedInboxThreadPage = {
    ...freshWithWindow,
    ...(fresh.conversation.id >= 4_000_000_000_000 &&
    !fresh.ownershipToken &&
    prevFirst.ownershipToken &&
    prevFirst.conversation.id === fresh.conversation.id
      ? { ownershipToken: prevFirst.ownershipToken }
      : {}),
    messages: mergeMessagesById(prevFirst.messages, fresh.messages),
    hasOlder: prevFirst.hasOlder,
    nextBefore: prevFirst.nextBefore,
  };
  return { ...current, pages: [mergedFirst, ...olderPages] };
}

export function clearConversationListUnread(
  data: InfiniteData<InboxConversationsPage, number> | undefined,
  conversationId: number
): InfiniteData<InboxConversationsPage, number> | undefined {
  if (!data) return data;
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      conversations: page.conversations.map((item) =>
        item.id === conversationId ? { ...item, unreadCount: 0 } : item
      ),
    })),
  };
}

export function flattenUniqueMessages(
  pages: CachedInboxThreadPage[] | undefined
): InboxMessage[] {
  const seen = new Set<number>();
  return sortInboxMessages(
    (pages ?? []).flatMap((page) => page.messages)
  ).filter((message) => {
    if (seen.has(message.id)) return false;
    seen.add(message.id);
    return true;
  });
}
