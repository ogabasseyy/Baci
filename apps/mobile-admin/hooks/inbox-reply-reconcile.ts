import type { InfiniteData } from '@tanstack/react-query';
import { fetchInboxThread } from '@/lib/merchant-inbox-api';
import type { InboxMessage, InboxThreadPage } from '@/schemas/merchant-inbox';

const MAX_RECONCILE_PAGES = 20;

export interface UncertainReplyTarget {
  clientMessageId: string;
  text: string;
  lastKnownId: number;
}

export type UncertainReconcileResult =
  | { status: 'delivered'; matchedId: number }
  | { status: 'absent' }
  | { status: 'incomplete' };

function coversUncertainInterval(
  minVisibleId: number,
  hasOlder: boolean,
  nextBefore: number | null,
  lastKnownId: number
): boolean {
  if (!hasOlder) {
    return true;
  }
  if (
    lastKnownId > 0 &&
    (minVisibleId <= lastKnownId ||
      (nextBefore !== null && nextBefore <= lastKnownId))
  ) {
    return true;
  }
  return false;
}

/**
 * Reconciles an unconfirmed reply across the full `(lastKnownId, now]` interval.
 * If subsequent traffic pushed the reply off the newest page (or gap recovery
 * discarded older cached pages), pages backward through `lastKnownId` before
 * allowing a resend.
 */
export async function reconcileUncertainReply(options: {
  conversationId: number;
  target: UncertainReplyTarget;
  refreshedMessages: InboxMessage[];
  cachedThread: InfiniteData<InboxThreadPage, number | undefined> | undefined;
  deliveredServerIds: Set<string>;
  ownershipToken?: string;
}): Promise<UncertainReconcileResult> {
  const {
    conversationId,
    target,
    refreshedMessages,
    cachedThread,
    deliveredServerIds,
  } = options;

  // A matching text from a legacy server is enough to avoid sending
  // twice, but it might be another operator's message. Only an exact
  // client ID establishes delivery. Keep searching past ambiguous rows.
  let ambiguous = false;
  const matchPage = (messages: InboxMessage[]) => {
    for (const m of messages) {
      if (m.sender !== 'store') continue;
      if (m.clientMessageId === target.clientMessageId) return m;
      if (
        !m.clientMessageId &&
        m.id > target.lastKnownId &&
        m.text.trim() === target.text &&
        !deliveredServerIds.has(`${conversationId}:${m.id}`)
      )
        ambiguous = true;
    }
  };
  const missing = (): UncertainReconcileResult =>
    ambiguous ? { status: 'incomplete' } : { status: 'absent' };
  const initialMatch = matchPage(refreshedMessages);
  if (initialMatch) {
    return { status: 'delivered', matchedId: initialMatch.id };
  }

  if (!cachedThread || cachedThread.pages.length === 0) {
    return missing();
  }

  const lastPage = cachedThread.pages[cachedThread.pages.length - 1];
  if (!lastPage) {
    return missing();
  }

  let cachedMinId = Number.POSITIVE_INFINITY;
  for (const page of cachedThread.pages) {
    const exact = matchPage(page.messages);
    if (exact) return { status: 'delivered', matchedId: exact.id };
    for (const msg of page.messages) {
      if (msg.id < cachedMinId) cachedMinId = msg.id;
    }
  }

  if (
    coversUncertainInterval(
      cachedMinId,
      Boolean(lastPage.hasOlder),
      lastPage.nextBefore ?? null,
      target.lastKnownId
    )
  ) {
    return missing();
  }

  let cursor: number | null = lastPage.nextBefore ?? null;
  let token = options.ownershipToken;
  for (let step = 0; step < MAX_RECONCILE_PAGES && cursor !== null; step++) {
    let page: InboxThreadPage;
    try {
      page = await fetchInboxThread(conversationId, cursor, token);
    } catch {
      return { status: 'incomplete' };
    }
    if (page.ownershipToken) {
      token = page.ownershipToken;
    }

    const match = matchPage(page.messages);
    if (match) {
      return { status: 'delivered', matchedId: match.id };
    }

    const pageMinId = page.messages.reduce(
      (min, m) => Math.min(min, m.id),
      Number.POSITIVE_INFINITY
    );
    const nextCursor = page.nextBefore ?? null;
    if (
      coversUncertainInterval(
        pageMinId,
        Boolean(page.hasOlder),
        nextCursor,
        target.lastKnownId
      )
    ) {
      return missing();
    }

    if (nextCursor === null || nextCursor >= cursor) {
      return { status: 'incomplete' };
    }
    cursor = nextCursor;
  }

  return { status: 'incomplete' };
}
