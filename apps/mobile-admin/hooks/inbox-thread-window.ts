import {
  createEmptyInboxWindowSnapshot,
  type InboxWindowSnapshot,
  isInboxWindowContinuous,
} from '@baci/shared';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { sortInboxMessages } from '@/lib/merchant-inbox-format';
import type { InboxMessage, InboxThreadPage } from '@/schemas/merchant-inbox';

const windowSnapshotsByClient = new WeakMap<
  QueryClient,
  Map<string, InboxWindowSnapshot>
>();
const serverSnapshotByPage = new WeakMap<
  InboxThreadPage,
  InboxWindowSnapshot
>();

/** Tags a raw server page-0 result without advancing the cache baseline yet. */
export function tagServerPageSnapshot(
  page: InboxThreadPage,
  snapshot: InboxWindowSnapshot
): void {
  serverSnapshotByPage.set(page, snapshot);
}

export function getServerPageSnapshot(
  page: InboxThreadPage | undefined
): InboxWindowSnapshot | undefined {
  return page ? serverSnapshotByPage.get(page) : undefined;
}

export function getCommittedInboxWindowSnapshot(
  queryClient: QueryClient,
  key: string,
  committedPage: InboxThreadPage | undefined
): InboxWindowSnapshot {
  const fromPage = committedPage
    ? serverSnapshotByPage.get(committedPage)
    : undefined;
  return (
    fromPage ??
    windowSnapshotsByClient.get(queryClient)?.get(key) ??
    createEmptyInboxWindowSnapshot()
  );
}

export function setCachedInboxWindowSnapshot(
  queryClient: QueryClient,
  key: string,
  snapshot: InboxWindowSnapshot
): void {
  let map = windowSnapshotsByClient.get(queryClient);
  if (!map) {
    map = new Map();
    windowSnapshotsByClient.set(queryClient, map);
  }
  map.set(key, snapshot);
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
  current: InfiniteData<InboxThreadPage, number | undefined> | undefined,
  fresh: InboxThreadPage,
  fetchedWindow: InboxWindowSnapshot
): InfiniteData<InboxThreadPage, number | undefined> {
  if (!current || current.pages.length === 0) {
    return { pages: [fresh], pageParams: [undefined] };
  }
  const [prevFirst, ...olderPages] = current.pages;
  if (!prevFirst) {
    return { ...current, pages: [fresh, ...olderPages] };
  }

  if (
    !fetchedWindow.initialized ||
    !isInboxWindowContinuous(fetchedWindow, fresh)
  ) {
    // A burst (visible or hidden) moved the window with no overlap: reset so
    // pagination walks continuously down through the gap from `fresh.nextBefore`.
    const freshMaxId = fresh.messages.reduce(
      (max, m) => Math.max(max, m.id),
      0
    );
    const localNewer =
      freshMaxId > 0
        ? prevFirst.messages.filter(
            (m) => !fetchedWindow.ids.has(m.id) && m.id > freshMaxId
          )
        : [];
    const resetFirst: InboxThreadPage =
      localNewer.length > 0
        ? { ...fresh, messages: mergeMessagesById(localNewer, fresh.messages) }
        : fresh;
    return { pages: [resetFirst], pageParams: [undefined] };
  }

  const mergedFirst: InboxThreadPage = {
    ...fresh,
    messages: mergeMessagesById(prevFirst.messages, fresh.messages),
    hasOlder: prevFirst.hasOlder,
    nextBefore: prevFirst.nextBefore,
  };
  return { ...current, pages: [mergedFirst, ...olderPages] };
}
