import 'server-only';

import { generateChatAutoReply } from '@/ai/chat-auto-reply';
import { SANTA_NEUTRAL_REPLY } from '@/ai/santa-wish-handover';
import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import {
  CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH,
  CHAT_AUTO_REPLY_MIN_CONFIDENCE,
  type ChatAutoReply,
} from '@/schemas/chat-auto-reply';
import { CHAT_SANTA_OFFERS_KEY } from '@/schemas/chat-santa-offer';
import type { ChatWebhookMessageCreated } from '@/schemas/chat-webhook';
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
  type ChatAutoReplyOutcome,
  handOver,
  isStillPending,
  updateLabels,
  withDeadline,
} from './chat-auto-reply-handover';
import {
  isLatestChatMessage,
  loadChatAutoReplyHistoryWithStatus,
} from './chat-auto-reply-history';
import {
  CHAT_LABEL_AI,
  CHAT_LABEL_MERCHANT,
  CHAT_LABEL_NEEDS_HUMAN,
} from './chat-auto-reply-labels';
import { prepareChatwootProductCards } from './prepare-product-cards';
import {
  santaHandoverNote,
  santaHandoverPushBody,
} from './santa-handover-note';

export type { ChatAutoReplyOutcome } from './chat-auto-reply-handover';

const HISTORY_DEADLINE_MS = 6_000;
const WORK_DEADLINE_MS = 30_000;

function needsHandover(draft: ChatAutoReply): string | null {
  if (draft.needsHuman) return 'the question needs a person';
  if (draft.confidence < CHAT_AUTO_REPLY_MIN_CONFIDENCE) {
    return 'the assistant was not confident enough';
  }
  return null;
}

/**
 * Answers one customer message as the store's assistant, or hands the
 * conversation to a person. Never throws: the webhook has already been
 * acknowledged, so a failure here only means the customer waits for a person.
 */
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
  const work = await withDeadline(
    (async () => {
      // A slow or failed read is an unknown earlier chat, not an empty one.
      const { turns: history, complete: historyComplete } = await withDeadline(
        loadChatAutoReplyHistoryWithStatus(binding, conversationId, event.id),
        HISTORY_DEADLINE_MS,
        { turns: [], complete: false }
      );
      const generated = await generateChatAutoReply({
        merchantId: binding.merchantId,
        conversationId,
        question,
        history,
        // A cut-off question hides words too, like an unread earlier chat.
        historyComplete:
          historyComplete &&
          (event.content ?? '').trim().length <=
            CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH,
      });
      const latest = await isLatestChatMessage(
        binding,
        conversationId,
        event.id
      );
      return { generated, latest };
    })().catch(() => null),
    WORK_DEADLINE_MS,
    null
  );
  if (!work) {
    return handOver(binding, event, 'the assistant took too long');
  }
  const { generated: result, latest } = work;
  // A later customer message has its own run; skip if superseded.
  if (latest === false) return 'skipped';
  // If history could not be read, hand over rather than leaving them pending.
  if (latest === null) {
    return handOver(binding, event, 'the chat could not be read');
  }
  if (!result.ok) {
    return handOver(binding, event, 'the assistant was unavailable');
  }
  const reason = needsHandover(result.reply);
  if (reason) return handOver(binding, event, reason);
  // Santa passes the wish to an "elf", a person: queue the chat first, and
  // only then tell the shopper, with the wish in the note and the push.
  if (result.santaHandover) {
    return handOver(binding, event, santaHandoverNote(result.santaHandover), {
      customerMessage: result.reply.reply,
      pushBody: santaHandoverPushBody(result.santaHandover),
      ifMoveFails: SANTA_NEUTRAL_REPLY,
    });
  }

  // Recheck right before sending in case a person replied meanwhile.
  if (!(await isStillPending(binding, conversationId))) return 'skipped';
  const sent = await postAssistantMessage(binding, {
    conversationId,
    content: result.reply.reply,
    ...(result.santaOffers?.length
      ? { contentAttributes: { [CHAT_SANTA_OFFERS_KEY]: result.santaOffers } }
      : {}),
    ...(result.checkoutName
      ? { checkoutName: { for_message_id: event.id, ...result.checkoutName } }
      : {}),
    ...(result.suggestions?.length
      ? {
          followUps: { for_message_id: event.id, actions: result.suggestions },
        }
      : {}),
  });
  // A rejected reply (an expired bot credential, say) must not leave the
  // customer pending with nobody queued: a person takes it from here.
  if (!sent) {
    return handOver(binding, event, 'the reply could not be sent');
  }
  if (result.cards?.length) {
    const cards = await prepareChatwootProductCards(
      binding.merchantId,
      result.cards
    );
    if (await isStillPending(binding, conversationId)) {
      const cardSent = await postAssistantMessage(binding, {
        conversationId,
        content: cards.map((card) => card.name).join(', '),
        cards,
        ...(result.cartAction
          ? { cartAction: { for_message_id: event.id, ...result.cartAction } }
          : {}),
      });
      if (!cardSent) {
        return handOver(binding, event, 'the product cards could not be sent');
      }
    }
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
