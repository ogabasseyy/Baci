import { compareMerchantInboxMessages } from '@/lib/chatwoot/merchant-inbox-projection';
import type {
  MerchantInboxConversation,
  MerchantInboxMessage,
} from '@/schemas/merchant-inbox';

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
): {
  remaining: PendingReply[];
  forConversation: MerchantInboxMessage[];
  expiredIds: Set<number>;
} {
  const polledIds = new Set(polledMessages.map((m) => m.id));
  const expiredIds = new Set<number>();
  const remaining: PendingReply[] = [];
  for (const entry of pending) {
    const expired = now - entry.sentAt >= PENDING_REPLY_TTL_MS;
    if (expired) {
      if (
        entry.conversationId === conversationId &&
        !polledIds.has(entry.message.id)
      ) {
        expiredIds.add(entry.message.id);
      }
      continue;
    }
    if (
      entry.conversationId !== conversationId ||
      !polledIds.has(entry.message.id)
    ) {
      remaining.push(entry);
    }
  }
  const forConversation = remaining
    .filter((entry) => entry.conversationId === conversationId)
    .map((entry) => entry.message);
  return { remaining, forConversation, expiredIds };
}

export function mergeMessage(
  messages: MerchantInboxMessage[],
  message: MerchantInboxMessage
): MerchantInboxMessage[] {
  return messages.some((existing) => existing.id === message.id)
    ? messages
    : [...messages, message].sort(compareMerchantInboxMessages);
}

export function computeThreadReadPlan(input: {
  conversations: MerchantInboxConversation[];
  conversationId: number;
  serverConversation: MerchantInboxConversation | undefined;
  messages: MerchantInboxMessage[];
  lastAcknowledgedId: number;
}): {
  shouldClearLocal: boolean;
  shouldMarkServer: boolean;
  watermark: number;
} {
  const listUnread =
    input.conversations.find((c) => c.id === input.conversationId)
      ?.unreadCount ?? 0;
  const serverUnread = input.serverConversation?.unreadCount;
  const watermark = input.messages.reduce(
    (max, m) => Math.max(max, m.id),
    input.serverConversation?.lastMessage?.id ?? 0
  );
  return {
    shouldClearLocal: listUnread > 0 || (serverUnread ?? 0) > 0,
    shouldMarkServer:
      (serverUnread ?? listUnread) > 0 && watermark > input.lastAcknowledgedId,
    watermark,
  };
}

export function clearConversationUnread(
  conversations: MerchantInboxConversation[],
  conversationId: number
): MerchantInboxConversation[] {
  return conversations.map((c) =>
    c.id === conversationId ? { ...c, unreadCount: 0 } : c
  );
}

export function applyPolledThreadMessages(
  current: MerchantInboxMessage[],
  polled: MerchantInboxMessage[],
  pendingForChat: MerchantInboxMessage[],
  expiredIds: Set<number>,
  hasGap: boolean
): MerchantInboxMessage[] {
  const incoming = [...polled, ...pendingForChat];
  if (hasGap) return mergeUniqueMessages([], incoming);
  const base =
    expiredIds.size > 0
      ? current.filter((m) => !expiredIds.has(m.id))
      : current;
  return mergeUniqueMessages(base, incoming);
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

export function markDirectClosed(
  rows: MerchantInboxConversation[],
  id: number
): MerchantInboxConversation[] {
  return rows.map((row) =>
    row.id === id && row.status !== 'resolved'
      ? { ...row, status: 'resolved', unreadCount: 0 }
      : row
  );
}

/** One read acknowledgement stream per selected thread. A failed write can retry on the next refresh. */
export function createThreadReadSync(
  mark: (id: number, receipt?: string) => Promise<boolean>
) {
  let lastAcknowledgedId = -1;
  let inFlight = false;
  return (
    input: Omit<
      Parameters<typeof computeThreadReadPlan>[0],
      'lastAcknowledgedId'
    >,
    receipt: string | undefined,
    clear: () => void
  ) => {
    if (
      inFlight ||
      document.hidden ||
      (input.conversationId >= 4_000_000_000_000 && !receipt)
    )
      return;
    const plan = computeThreadReadPlan({ ...input, lastAcknowledgedId });
    if (plan.shouldClearLocal) clear();
    if (!plan.shouldMarkServer) return;
    inFlight = true;
    void mark(input.conversationId, receipt).then(
      (ok) => {
        inFlight = false;
        if (ok)
          lastAcknowledgedId = Math.max(lastAcknowledgedId, plan.watermark);
      },
      () => {
        inFlight = false;
      }
    );
  };
}
