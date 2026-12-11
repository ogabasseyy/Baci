import { PRODUCT_CARD_READ_BUDGET_MS } from '@/config/product-card-read-budget';
import 'server-only';

import { generateChatAutoReply } from '@/ai/chat-auto-reply';
import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import {
  CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH,
  CHAT_AUTO_REPLY_MIN_CONFIDENCE,
  type ChatAutoReply,
} from '@/schemas/chat-auto-reply';
import type { ChatWebhookMessageCreated } from '@/schemas/chat-webhook';
import { buildAssistantReplyAttributes } from './build-assistant-reply-attributes';
import {
  getConversationSnapshot,
  postAssistantMessage,
  setConversationLabels,
  setConversationStatus,
} from './chat-auto-reply-client';
import type { ChatAutoReplyBinding } from './chat-auto-reply-config';
import {
  decideChatAutoReply,
  isMerchantReply,
} from './chat-auto-reply-decision';
import {
  isLatestChatMessage,
  loadChatAutoReplyHistory,
} from './chat-auto-reply-history';
import {
  CHAT_LABEL_AI,
  CHAT_LABEL_MERCHANT,
  CHAT_LABEL_NEEDS_HUMAN,
  mergeChatLabels,
} from './chat-auto-reply-labels';
import {
  CHAT_EVENT_NAME_MAX_LENGTH,
  normalizeChatEventText,
} from './chat-event-intake';
import { alertMerchantOfHandover } from './chat-handover-alert';
import { MERCHANT_INBOX_REQUEST_TIMEOUT_MS } from './merchant-inbox-provider-read';
import { prepareChatwootProductCards } from './prepare-product-cards';

const HANDOVER_MESSAGE =
  "Thanks for your message. I'm passing this to our team, and someone will reply here shortly.";
export type ChatAutoReplyOutcome =
  | 'replied'
  | 'handed_over'
  | 'skipped'
  | 'failed';

const HISTORY_DEADLINE_MS = 6_000;
const GENERATION_WINDOW_MS = 25_000;
// The freshness check reads conversation ownership, then the current messages.
const POST_GENERATION_WINDOW_MS =
  PRODUCT_CARD_READ_BUDGET_MS + 2 * MERCHANT_INBOX_REQUEST_TIMEOUT_MS + 500;
const HANDOVER_ALERT_DEADLINE_MS = 5_000;

async function updateLabels(
  binding: ChatAutoReplyBinding,
  conversationId: number,
  change: { add?: readonly string[]; remove?: readonly string[] },
  options: { onlyIfAssistantOwns?: boolean } = {}
): Promise<boolean> {
  const live = await getConversationSnapshot(binding, conversationId);
  // The provider replaces the whole list, so without a live read a write
  // could silently drop someone else's label: skip it instead.
  if (!live) return false;
  if (options.onlyIfAssistantOwns && live.status !== 'pending') return true;
  return setConversationLabels(binding, {
    conversationId,
    labels: mergeChatLabels(live.labels, change),
  });
}

async function isStillPending(
  binding: ChatAutoReplyBinding,
  conversationId: number
): Promise<boolean> {
  const live = await getConversationSnapshot(binding, conversationId);
  return live?.status === 'pending';
}

async function handOver(
  binding: ChatAutoReplyBinding,
  event: ChatWebhookMessageCreated,
  reason: string
): Promise<ChatAutoReplyOutcome> {
  const conversationId = event.conversation.id;
  if (!(await isStillPending(binding, conversationId))) return 'skipped';
  // The status move comes first: it is what stops the assistant. If it fails
  // the customer is not told anything, so the next message simply tries again
  // instead of promising a person who was never notified.
  const opened = await setConversationStatus(binding, {
    conversationId,
    status: 'open',
  });
  if (!opened) return 'failed';
  // Alert the merchant as soon as the chat enters the person queue; DB applies
  // their alert level, and a slow/failed alert never blocks the reply/labels.
  const alert = alertMerchantOfHandover({
    merchantId: binding.merchantId,
    eventKey: `chat-handover-${event.account.id}-${event.id}`,
    conversationId,
    customerName: normalizeChatEventText(
      event.sender?.name,
      CHAT_EVENT_NAME_MAX_LENGTH
    ),
  }).catch(() => undefined);
  await postAssistantMessage(binding, {
    conversationId,
    content: HANDOVER_MESSAGE,
  });
  await postAssistantMessage(binding, {
    conversationId,
    content: `Assistant handed this over: ${reason}.`,
    isPrivate: true,
  });
  await updateLabels(binding, conversationId, {
    add: [CHAT_LABEL_NEEDS_HUMAN],
    remove: [CHAT_LABEL_AI],
  });
  await withDeadline(alert, HANDOVER_ALERT_DEADLINE_MS, undefined);
  return 'handed_over';
}

async function withDeadline<T>(
  work: Promise<T>,
  ms: number,
  fallback: T
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

function needsHandover(draft: ChatAutoReply): string | null {
  if (draft.needsHuman) return 'the question needs a person';
  if (draft.confidence < CHAT_AUTO_REPLY_MIN_CONFIDENCE) {
    return 'the assistant was not confident enough';
  }
  return null;
}

/** Replies in a pending conversation or hands it over to staff. */
export async function runChatAutoReply(
  binding: ChatAutoReplyBinding,
  event: ChatWebhookMessageCreated
): Promise<ChatAutoReplyOutcome> {
  const decision = decideChatAutoReply(event, {
    semanticHandoff:
      isOxygenStorefrontStagingEnabled() ||
      process.env.EKAETTE_CHATWOOT_CHECKOUT_ENABLED === 'true',
  });
  if (decision.action === 'skip') return 'skipped';
  const conversationId = event.conversation.id;
  if (decision.action === 'handover') {
    return handOver(
      binding,
      event,
      decision.reason === 'customer_sent_attachment'
        ? 'the customer sent an attachment the assistant cannot read'
        : 'the customer asked for a person'
    );
  }

  const question = (event.content ?? '')
    .trim()
    .slice(0, CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH);
  const generationDeadline = Date.now() + GENERATION_WINDOW_MS;
  const work = await withDeadline(
    (async () => {
      const history = await withDeadline(
        loadChatAutoReplyHistory(binding, conversationId, event.id),
        HISTORY_DEADLINE_MS,
        []
      );
      const generated = await withDeadline(
        generateChatAutoReply({
          merchantId: binding.merchantId,
          conversationId,
          question,
          history,
          deadlineMs: generationDeadline,
        }),
        Math.max(0, generationDeadline - Date.now()),
        null
      );
      if (!generated) return null;
      const cards =
        generated.ok && generated.storeSlug && generated.cards?.length
          ? await prepareChatwootProductCards(
              binding.merchantId,
              generated.cards,
              generated.storeSlug
            )
          : [];
      const latest = await isLatestChatMessage(
        binding,
        conversationId,
        event.id
      );
      return { generated, latest, cards };
    })().catch(() => null),
    GENERATION_WINDOW_MS + POST_GENERATION_WINDOW_MS,
    null
  );
  if (!work) return handOver(binding, event, 'the assistant took too long');
  const { generated: result, latest, cards } = work;
  if (latest === false) return 'skipped';
  if (latest === null)
    return handOver(binding, event, 'the chat could not be read');
  if (!result.ok || (result.cards?.length && !result.storeSlug))
    return handOver(binding, event, 'the assistant was unavailable');
  const reason = needsHandover(result.reply);
  if (reason) return handOver(binding, event, reason);
  const partialCards = cards.length < (result.cards?.length ?? 0);
  if (
    (partialCards && (!cards.length || result.shoppingState?.targets.length)) ||
    (result.santaOffers?.length &&
      (partialCards || cards.some((card) => card.storefrontOnly)))
  )
    return handOver(binding, event, 'the product options were unavailable');
  if (!(await isStillPending(binding, conversationId))) return 'skipped';
  const sent = await postAssistantMessage(binding, {
    conversationId,
    content: partialCards
      ? `${result.reply.reply}\n\nI could only link the product options shown below.`
      : result.reply.reply,
    contentAttributes: buildAssistantReplyAttributes(result),
    checkoutName: result.checkoutName
      ? { for_message_id: event.id, ...result.checkoutName }
      : undefined,
    followUps: result.suggestions?.length
      ? { for_message_id: event.id, actions: result.suggestions }
      : undefined,
    specHighlights: result.specHighlights?.length
      ? result.specHighlights
      : undefined,
    deliveryQuote: result.deliveryQuote,
  });
  if (!sent) return handOver(binding, event, 'the reply could not be sent');
  if (cards.length && (await isStillPending(binding, conversationId))) {
    const cardSent = await postAssistantMessage(binding, {
      conversationId,
      content: cards.map((card) => card.name).join(', '),
      contentAttributes: { ekaette_shopping_state: result.shoppingState },
      cards,
      cartAction: result.cartAction
        ? { for_message_id: event.id, ...result.cartAction }
        : undefined,
      comparisonCard: partialCards ? undefined : result.comparisonCard,
    });
    if (!cardSent)
      return handOver(binding, event, 'the product cards could not be sent');
  }
  await updateLabels(
    binding,
    conversationId,
    {
      add: [CHAT_LABEL_AI],
      remove: [CHAT_LABEL_NEEDS_HUMAN, CHAT_LABEL_MERCHANT],
    },
    { onlyIfAssistantOwns: true }
  );
  return 'replied';
}

/**
 * A staff reply takes the conversation over: it moves to the person's queue
 * (so the assistant stops) and the "handled by" label switches to merchant.
 */
export async function recordMerchantTakeover(
  binding: ChatAutoReplyBinding,
  event: ChatWebhookMessageCreated
): Promise<ChatAutoReplyOutcome> {
  if (!isMerchantReply(event)) return 'skipped';
  const conversationId = event.conversation.id;
  // The status move stops the assistant. Recheck live status so stale
  // webhooks do not overwrite staff-resolved or snoozed conversations.
  const live = await getConversationSnapshot(binding, conversationId);
  let moved = live !== null;
  if (live?.status === 'pending') {
    moved = await setConversationStatus(binding, {
      conversationId,
      status: 'open',
    });
  }
  const done = await updateLabels(binding, conversationId, {
    add: [CHAT_LABEL_MERCHANT],
    remove: [CHAT_LABEL_AI, CHAT_LABEL_NEEDS_HUMAN],
  });
  return done && moved ? 'replied' : 'failed';
}
