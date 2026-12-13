import type { InfiniteData } from '@tanstack/react-query';
import { sortInboxMessages } from '@/lib/merchant-inbox-format';
import type { InboxMessage, InboxThreadPage } from '@/schemas/merchant-inbox';

export interface FetchedWindowSnapshot {
  ids: Set<number>;
  maxId: number;
}

export function snapshotWindow(
  messages: InboxMessage[]
): FetchedWindowSnapshot {
  const ids = new Set<number>();
  let maxId = 0;
  for (const item of messages) {
    ids.add(item.id);
    if (item.id > maxId) maxId = item.id;
  }
  return { ids, maxId };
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

/**
 * Evaluates continuity strictly against server-fetched provider messages,
 * excluding individually appended local sends so a new send cannot mask a gap.
 */
export function isWindowContinuous(
  fetchedWindow: FetchedWindowSnapshot,
  fresh: InboxThreadPage
): boolean {
  if (
    fetchedWindow.ids.size === 0 ||
    !fresh.hasOlder ||
    fresh.messages.length === 0
  ) {
    return true;
  }
  const freshIds = new Set(fresh.messages.map((m) => m.id));
  for (const id of fetchedWindow.ids) {
    if (freshIds.has(id)) return true;
  }
  const freshMinId = fresh.messages.reduce(
    (min, m) => Math.min(min, m.id),
    Number.POSITIVE_INFINITY
  );
  return freshMinId <= fetchedWindow.maxId + 1;
}

export function mergeRefreshedFirstPage(
  current: InfiniteData<InboxThreadPage, number | undefined> | undefined,
  fresh: InboxThreadPage,
  fetchedWindow: FetchedWindowSnapshot
): InfiniteData<InboxThreadPage, number | undefined> {
  if (!current || current.pages.length === 0) {
    return { pages: [fresh], pageParams: [undefined] };
  }
  const [prevFirst, ...olderPages] = current.pages;
  if (!prevFirst || prevFirst.messages.length === 0) {
    return { ...current, pages: [fresh, ...olderPages] };
  }

  if (!isWindowContinuous(fetchedWindow, fresh)) {
    // A burst larger than one provider page arrived with no overlap: reset so
    // pagination walks continuously through the gap from `fresh.nextBefore`.
    const freshMaxId = fresh.messages.reduce(
      (max, m) => Math.max(max, m.id),
      0
    );
    const localNewer = prevFirst.messages.filter(
      (m) => !fetchedWindow.ids.has(m.id) && m.id > freshMaxId
    );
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
