export interface InboxWindowSnapshot {
  /** Server-fetched visible message IDs from the most recent page-0 read. */
  ids: Set<number>;
  /** Highest visible server message ID from that read (0 when empty). */
  maxId: number;
  /** Cursor (`nextBefore`) returned by that read when `hasOlder` was true. */
  nextBefore: number | null;
  /** True once at least one server page-0 read has completed. */
  initialized: boolean;
}

export interface InboxWindowPageInput {
  messages: readonly { id: number }[];
  hasOlder?: boolean;
  nextBefore?: number | null;
}

export function createEmptyInboxWindowSnapshot(): InboxWindowSnapshot {
  return { ids: new Set(), maxId: 0, nextBefore: null, initialized: false };
}

export function snapshotInboxWindow(
  page: InboxWindowPageInput
): InboxWindowSnapshot {
  const ids = new Set<number>();
  let maxId = 0;
  for (const item of page.messages) {
    ids.add(item.id);
    if (item.id > maxId) maxId = item.id;
  }
  return {
    ids,
    maxId,
    nextBefore: page.hasOlder ? (page.nextBefore ?? null) : null,
    initialized: true,
  };
}

/**
 * Checks whether a refreshed latest page is continuous with the previously
 * fetched server window (excluding locally appended replies).
 *
 * Also handles empty visible pages (e.g. multiple pages of filtered private or
 * activity rows) where `hasOlder` is true: if `fresh.nextBefore` jumped past
 * the previous window's high-water mark (or previous empty cursor), unseen
 * messages may sit in the gap, so this returns `false` to trigger a reset.
 */
export function isInboxWindowContinuous(
  baseline: InboxWindowSnapshot,
  fresh: InboxWindowPageInput
): boolean {
  if (!baseline.initialized || !fresh.hasOlder) {
    return true;
  }
  const freshNextBefore = fresh.nextBefore ?? null;
  if (fresh.messages.length === 0) {
    if (freshNextBefore === null) return false;
    if (baseline.ids.size > 0) {
      return freshNextBefore <= baseline.maxId + 1;
    }
    return (
      baseline.nextBefore !== null && freshNextBefore <= baseline.nextBefore
    );
  }
  const freshMinId = fresh.messages.reduce(
    (min, m) => Math.min(min, m.id),
    Number.POSITIVE_INFINITY
  );
  if (baseline.ids.size === 0) {
    return baseline.nextBefore !== null && freshMinId <= baseline.nextBefore;
  }
  const freshIds = new Set(fresh.messages.map((m) => m.id));
  for (const id of baseline.ids) {
    if (freshIds.has(id)) return true;
  }
  return freshMinId <= baseline.maxId + 1;
}
