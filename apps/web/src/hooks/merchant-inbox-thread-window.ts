import { compareMerchantInboxMessages } from '@/lib/chatwoot/merchant-inbox-projection';
import type { MerchantInboxMessage } from '@/schemas/merchant-inbox';

export const PENDING_REPLY_TTL_MS = 60_000;

export interface PendingReply {
  conversationId: number;
  message: MerchantInboxMessage;
  sentAt: number;
}

export function reconcilePendingReplies(
  pending: PendingReply[],
  conversationId: number,
  polledMessages: MerchantInboxMessage[],
  now: number
): { remaining: PendingReply[]; forConversation: MerchantInboxMessage[] } {
  const polledIds = new Set(polledMessages.map((m) => m.id));
  const remaining = pending.filter(
    (entry) =>
      now - entry.sentAt < PENDING_REPLY_TTL_MS &&
      (entry.conversationId !== conversationId ||
        !polledIds.has(entry.message.id))
  );
  const forConversation = remaining
    .filter((entry) => entry.conversationId === conversationId)
    .map((entry) => entry.message);
  return { remaining, forConversation };
}

export interface FetchedWindowSnapshot {
  ids: Set<number>;
  maxId: number;
}

export function snapshotWindow(
  messages: MerchantInboxMessage[]
): FetchedWindowSnapshot {
  const ids = new Set<number>();
  let maxId = 0;
  for (const item of messages) {
    ids.add(item.id);
    if (item.id > maxId) maxId = item.id;
  }
  return { ids, maxId };
}

export function mergeMessage(
  messages: MerchantInboxMessage[],
  message: MerchantInboxMessage
): MerchantInboxMessage[] {
  return messages.some((existing) => existing.id === message.id)
    ? messages
    : [...messages, message].sort(compareMerchantInboxMessages);
}

export function mergeUniqueMessages(
  existing: MerchantInboxMessage[],
  incoming: MerchantInboxMessage[]
): MerchantInboxMessage[] {
  const byId = new Map<number, MerchantInboxMessage>();
  for (const item of existing) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()].sort(compareMerchantInboxMessages);
}

/**
 * Returns true when a newly fetched latest page has older messages behind it
 * and shares neither ID overlap nor contiguity with the previous server window.
 */
export function hasNonOverlappingMessageGap(
  baseline: FetchedWindowSnapshot,
  fresh: MerchantInboxMessage[],
  freshHasOlder: boolean
): boolean {
  if (baseline.ids.size === 0 || !freshHasOlder || fresh.length === 0) {
    return false;
  }
  const freshIds = new Set(fresh.map((m) => m.id));
  for (const id of baseline.ids) {
    if (freshIds.has(id)) return false;
  }
  const freshMinId = fresh.reduce(
    (min, m) => Math.min(min, m.id),
    Number.POSITIVE_INFINITY
  );
  return freshMinId > baseline.maxId + 1;
}
