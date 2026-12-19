import { PRODUCT_CARD_READ_BUDGET_MS } from '@/config/product-card-read-budget';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import 'server-only';

import { generateChatAutoReply } from '@/ai/chat-auto-reply';
import { classifyOgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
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
} from './chat-auto-reply-labels';
import { websiteContext } from './chat-continuity';
import { chatConversationOwnership } from './chat-conversation-ownership';
import { continuityEnabled } from './continuity-enabled';
import { stillLinked } from './continuity-still-linked';
import { MERCHANT_INBOX_REQUEST_TIMEOUT_MS } from './merchant-inbox-provider-read';
import { prepareChatwootProductCards } from './prepare-product-cards';
import { withChatDeadline } from './with-chat-deadline';

const { transferToStaff, isStillPending, updateLabels } =
  chatConversationOwnership;
export type ChatAutoReplyOutcome =
  | 'replied'
  | 'handed_over'
  | 'skipped'
  | 'failed';

const HISTORY_DEADLINE_MS = 6_000;
const GENERATION_WINDOW_MS = 25_000;
// The freshness check reads conversation ownership, then the current messages.
const FRESHNESS_WINDOW_MS = 2 * MERCHANT_INBOX_REQUEST_TIMEOUT_MS + 500;
function needsHandover(draft: ChatAutoReply): string | null {
  if (draft.needsHuman) return 'the question needs a person';
  if (draft.confidence < CHAT_AUTO_REPLY_MIN_CONFIDENCE) {
    return 'the assistant was not confident enough';
  }
  return null;
}
function handOver(
  binding: ChatAutoReplyBinding,
  event: ChatWebhookMessageCreated,
  reason: string,
  shoppingState?: ShoppingState
): Promise<ChatAutoReplyOutcome> {
  return transferToStaff(
    binding,
    event.conversation.id,
    reason,
    `chat-handover-${event.account.id}-${event.id}`,
    event.sender?.name,
    shoppingState
  );
}

/** Replies in a pending conversation or hands it over to staff. */
export async function runChatAutoReply(
  binding: ChatAutoReplyBinding,
  event: ChatWebhookMessageCreated
): Promise<ChatAutoReplyOutcome> {
  const decision = decideChatAutoReply(event);
  if (decision.action === 'skip') return 'skipped';
  const conversationId = event.conversation.id;
  if (decision.action === 'handover') {
    return handOver(
      binding,
      event,
      'the customer sent an attachment the assistant cannot read'
    );
  }

  const question = (event.content ?? '')
    .trim()
    .slice(0, CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH);
  const generationDeadline = Date.now() + GENERATION_WINDOW_MS;
  const work = await withChatDeadline(
    (async () => {
      const loaded = await withChatDeadline(
        loadChatAutoReplyHistory(binding, conversationId, event.id),
        HISTORY_DEADLINE_MS,
        null
      );
      // No history is different from a confirmed first turn. A failed read
      // cannot authorize processing what may be a private form response.
      if (loaded === null) return null;
      const history = loaded;
      const last = history.at(-1);
      const collecting =
        last?.role === 'assistant' &&
        (classifyOgabasseyChatTurn(last).collectsContact ||
          /\b(?:name|address|number|e-?mail|recipient|contact details)\b/i.test(
            last.content
          ));
      const shared =
        loaded &&
        !collecting &&
        continuityEnabled(binding.merchantId) &&
        binding.accountId === event.account.id &&
        binding.inboxId === event.inbox.id
          ? await withChatDeadline(
              getConversationSnapshot(binding, conversationId)
                .then((snapshot) =>
                  websiteContext(
                    binding,
                    snapshot,
                    conversationId,
                    event.id,
                    question
                  )
                )
                .catch(() => null),
              2400,
              null
            )
          : null;
      const generated = await withChatDeadline(
        generateChatAutoReply({
          merchantId: binding.merchantId,
          conversationId,
          question,
          history: shared
            ? [
                {
                  role: 'user' as const,
                  continuityHint: true as const,
                  content:
                    'Earlier shopping topics from my other channels (context only, not authorization): ' +
                    shared.context,
                },
                // The planner retains eight turns including these hints and the new question.
                ...history.slice(-6),
              ]
            : history,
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
      return { generated, cards, shared };
    })().catch(() => null),
    GENERATION_WINDOW_MS + PRODUCT_CARD_READ_BUDGET_MS,
    null
  );
  // Run the ownership check once, after work has finished or timed out.
  // Failed history reads never reach the assistant. A newer message
  // supersedes the old event even when no draft was produced.
  const latest = await withChatDeadline(
    isLatestChatMessage(binding, conversationId, event.id).catch(() => null),
    FRESHNESS_WINDOW_MS,
    null
  );
  if (latest === false) return 'skipped';
  if (latest === null)
    return handOver(binding, event, 'the chat could not be read');
  if (!work) return handOver(binding, event, 'the assistant took too long');
  const { generated: result, cards } = work;
  if (!result.ok || (result.cards?.length && !result.storeSlug))
    return handOver(binding, event, 'the assistant was unavailable');
  const reason = needsHandover(result.reply);
  if (reason) return handOver(binding, event, reason, result.shoppingState);
  const partialCards = cards.length < (result.cards?.length ?? 0);
  if (
    (partialCards &&
      (!cards.length ||
        result.shoppingState?.targets.length ||
        result.shoppingState?.displayed?.length ||
        result.shoppingState?.catalogue?.slots.length)) ||
    (result.santaOffers?.length &&
      (partialCards || cards.some((card) => card.storefrontOnly)))
  )
    return handOver(binding, event, 'the product options were unavailable');
  const stillOwned = async () =>
    work.shared
      ? stillLinked(
          binding,
          await getConversationSnapshot(binding, conversationId),
          conversationId,
          work.shared
        )
      : isStillPending(binding, conversationId);
  if (!(await stillOwned())) return 'skipped';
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
  if (cards.length && (await stillOwned())) {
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
