import {
  chatComparisonCardSchema,
  chatDeliveryQuoteSchema,
  chatSpecHighlightsListSchema,
} from '@/schemas/chat-auto-reply';
import { shoppingStateSchema } from '@/schemas/ekaette-shopping-state';
import {
  type MerchantInboxConversation,
  type MerchantInboxMessage,
  type MerchantInboxSender,
  providerInboxConversationSchema,
  providerInboxMessageSchema,
} from '@/schemas/merchant-inbox';
import { INBOX_PRIORITIES } from '@/schemas/merchant-inbox-manage';

import { hasFollowUpLabel, tagsFromLabels } from './merchant-inbox-labels';

const MAX_TEXT_LENGTH = 4_000;
const MAX_NAME_LENGTH = 80;
const MAX_REFERER_PATH_LENGTH = 200;
const INCOMING = 0;
const OUTGOING = 1;
const TEMPLATE = 3;
const ASSISTANT_HANDOVER_PREFIX = 'Assistant handed this over:';
const STATUSES = new Set(['open', 'resolved', 'pending', 'snoozed']);
const PRIORITIES = new Set<string>(INBOX_PRIORITIES);

function sanitizeRefererPath(
  referer: string | null | undefined
): string | null {
  if (!referer?.trim()) return null;
  try {
    const url = new URL(referer.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    return pathname === '/'
      ? null
      : truncateByCodePoint(pathname, MAX_REFERER_PATH_LENGTH);
  } catch {
    return null;
  }
}

function toIso(seconds: number | null | undefined): string | null {
  if (typeof seconds !== 'number') return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function snoozeToIso(value: number | string | null | undefined): string | null {
  if (typeof value === 'number') return toIso(value);
  if (typeof value !== 'string' || !value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Cuts at `maxLength` UTF-16 units without splitting what a person sees as one
 * character: a surrogate pair, a flag, a family emoji or a letter with its
 * accents is kept whole or dropped whole.
 */
export function truncateByCodePoint(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  let kept = '';
  for (const { segment } of GRAPHEMES.segment(value)) {
    if (kept.length + segment.length > maxLength) break;
    kept += segment;
  }
  if (kept.length > 0) return kept;
  // One character longer than the whole cap: fall back to a plain cut that
  // still never leaves half a surrogate pair.
  const cut = value.slice(0, maxLength);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/** Oldest first by creation time; the id only breaks ties. */
export function compareMerchantInboxMessages(
  left: MerchantInboxMessage,
  right: MerchantInboxMessage
): number {
  if (left.createdAt !== right.createdAt) {
    return left.createdAt < right.createdAt ? -1 : 1;
  }
  return left.id - right.id;
}

function cardTitles(attributes: unknown): string[] {
  if (attributes === null || typeof attributes !== 'object') return [];
  const items = (attributes as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  return items
    .slice(0, 10)
    .map((item) =>
      item !== null &&
      typeof item === 'object' &&
      typeof (item as { title?: unknown }).title === 'string'
        ? (item as { title: string }).title.trim()
        : ''
    )
    .filter((title) => title.length > 0);
}

function extractRichEkaetteAttachments(
  attributes: unknown
): Pick<
  MerchantInboxMessage,
  'comparisonCard' | 'specHighlights' | 'deliveryQuote' | 'shoppingState'
> {
  if (attributes === null || typeof attributes !== 'object') return {};
  const record = attributes as Record<string, unknown>;
  const comparison = chatComparisonCardSchema.safeParse(
    record.ekaette_comparison_card
  );
  const specs = chatSpecHighlightsListSchema.safeParse(
    record.ekaette_spec_highlights
  );
  const delivery = chatDeliveryQuoteSchema.safeParse(
    record.ekaette_delivery_quote
  );
  const shopping = shoppingStateSchema.safeParse(record.ekaette_shopping_state);
  return {
    ...(shopping.success ? { shoppingState: shopping.data } : {}),
    ...(comparison.success ? { comparisonCard: comparison.data } : {}),
    ...(specs.success ? { specHighlights: specs.data } : {}),
    ...(delivery.success ? { deliveryQuote: delivery.data } : {}),
  };
}

/**
 * Projects one provider message to the merchant-safe shape. Returns null for
 * anything a merchant timeline must not show as a customer-visible message:
 * private notes, activity rows, and malformed payloads.
 */
export function projectMerchantInboxMessage(
  raw: unknown
): MerchantInboxMessage | null {
  const parsed = providerInboxMessageSchema.safeParse(raw);
  if (!parsed.success) return null;
  const message = parsed.data;
  const trimmedContent = (message.content ?? '').trim();
  const isAssistantHandoverNote =
    message.private === true &&
    message.message_type === OUTGOING &&
    message.sender?.type === 'agent_bot' &&
    trimmedContent.startsWith(ASSISTANT_HANDOVER_PREFIX);
  if (message.private === true && !isAssistantHandoverNote) return null;

  let sender: MerchantInboxSender;
  if (isAssistantHandoverNote) sender = 'system';
  else if (message.message_type === INCOMING) sender = 'customer';
  else if (message.message_type === OUTGOING) {
    sender = message.sender?.type === 'agent_bot' ? 'assistant' : 'store';
  } else if (message.message_type === TEMPLATE) sender = 'system';
  else return null;

  const createdAt = toIso(message.created_at);
  if (!createdAt) return null;

  const content = trimmedContent;
  const isCard = message.content_type === 'cards';
  const titles = isCard ? cardTitles(message.content_attributes) : [];
  const text = [content, ...titles].filter(Boolean).join('\n');
  const hasAttachment = (message.attachments?.length ?? 0) > 0;
  const kind = isCard
    ? 'product_card'
    : hasAttachment && !text
      ? 'other'
      : !message.content_type || message.content_type === 'text'
        ? 'text'
        : 'other';
  if (!text && kind !== 'other') return null;

  const attributes = message.content_attributes as
    | { ekaette_checkout_step?: unknown }
    | undefined;

  const richAttachments =
    sender === 'assistant'
      ? extractRichEkaetteAttachments(message.content_attributes)
      : {};
  const clientMessageId =
    typeof message.echo_id === 'string' &&
    /^[A-Za-z0-9_-]{8,64}$/.test(message.echo_id)
      ? message.echo_id
      : undefined;
  return {
    id: message.id,
    sender,
    kind,
    text: truncateByCodePoint(text, MAX_TEXT_LENGTH),
    createdAt,
    ...(clientMessageId ? { clientMessageId } : {}),
    ...(sender === 'assistant' && attributes?.ekaette_checkout_step === 'name'
      ? { checkoutNameRequested: true as const }
      : {}),
    ...richAttachments,
  };
}

/**
 * Projects one provider conversation, and only when it belongs to the bound
 * inbox: the inbox id is the tenant boundary inside a messaging account.
 */
export function projectMerchantInboxConversation(
  raw: unknown,
  inboxId: number
): MerchantInboxConversation | null {
  const parsed = providerInboxConversationSchema.safeParse(raw);
  if (!parsed.success) return null;
  const conversation = parsed.data;
  if (conversation.inbox_id !== inboxId) return null;
  if (!STATUSES.has(conversation.status)) return null;

  const name = conversation.meta?.sender?.name?.trim();
  const contactId = conversation.meta?.sender?.id ?? undefined;
  const refererPath = sanitizeRefererPath(
    conversation.additional_attributes?.referer
  );
  return {
    id: conversation.id,
    status: conversation.status as MerchantInboxConversation['status'],
    unreadCount: conversation.unread_count ?? 0,
    customerName: truncateByCodePoint(name || 'Customer', MAX_NAME_LENGTH),
    lastActivityAt: toIso(
      conversation.last_activity_at ?? conversation.created_at
    ),
    lastMessage: conversation.last_non_activity_message
      ? projectMerchantInboxMessage(conversation.last_non_activity_message)
      : null,
    ...(contactId ? { contactId } : {}),
    ...(refererPath ? { refererPath } : {}),
    tags: tagsFromLabels(conversation.labels ?? []),
    priority:
      conversation.priority && PRIORITIES.has(conversation.priority)
        ? (conversation.priority as (typeof INBOX_PRIORITIES)[number])
        : null,
    followUp: hasFollowUpLabel(conversation.labels ?? []),
    snoozedUntil:
      conversation.status === 'snoozed'
        ? snoozeToIso(conversation.snoozed_until)
        : null,
  };
}
