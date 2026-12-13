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

function findMatchingStoreReply(
  messages: InboxMessage[],
  target: UncertainReplyTarget,
  conversationId: number,
  deliveredServerIds: Set<string>
): InboxMessage | undefined {
  return messages.find((m) => {
    if (m.sender !== 'store') return false;
    if (m.clientMessageId) {
      return m.clientMessageId === target.clientMessageId;
    }
    // Legacy fallback when the server does not echo clientMessageId:
    // only match an unclaimed store message newer than target.lastKnownId.
    return (
      m.id > target.lastKnownId &&
      m.text.trim() === target.text &&
      !deliveredServerIds.has(`${conversationId}:${m.id}`)
    );
  });
}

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

  const initialMatch = findMatchingStoreReply(
    refreshedMessages,
    target,
    conversationId,
    deliveredServerIds
  );
  if (initialMatch) {
    return { status: 'delivered', matchedId: initialMatch.id };
  }

  if (!cachedThread || cachedThread.pages.length === 0) {
    return { status: 'absent' };
  }

  const lastPage = cachedThread.pages[cachedThread.pages.length - 1];
  if (!lastPage) {
    return { status: 'absent' };
  }

  let cachedMinId = Number.POSITIVE_INFINITY;
  for (const page of cachedThread.pages) {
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
    return { status: 'absent' };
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

    const match = findMatchingStoreReply(
      page.messages,
      target,
      conversationId,
      deliveredServerIds
    );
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
      return { status: 'absent' };
    }

    if (nextCursor === null || nextCursor >= cursor) {
      return { status: 'incomplete' };
    }
    cursor = nextCursor;
  }

  return { status: 'incomplete' };
}
