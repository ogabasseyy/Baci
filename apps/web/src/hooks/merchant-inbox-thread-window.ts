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
