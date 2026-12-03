import 'server-only';

import type { ChatWebhookMessageCreated } from '@/schemas/chat-webhook';
import {
  getConversationSnapshot,
  postAssistantMessage,
  setConversationLabels,
  setConversationStatus,
} from './chat-auto-reply-client';
import type { ChatAutoReplyBinding } from './chat-auto-reply-config';
import {
  CHAT_LABEL_AI,
  CHAT_LABEL_NEEDS_HUMAN,
  mergeChatLabels,
} from './chat-auto-reply-labels';
import {
  CHAT_EVENT_NAME_MAX_LENGTH,
  normalizeChatEventText,
} from './chat-event-intake';
import { alertMerchantOfHandover } from './chat-handover-alert';

const HANDOVER_MESSAGE =
  "Thanks for your message. I'm passing this to our team, and someone will reply here shortly.";

export type ChatAutoReplyOutcome =
  | 'replied'
  | 'handed_over'
  | 'skipped'
  | 'failed';

// The merchant alert starts at the queue move and runs alongside the customer
// message and the labels, so this only bounds what is left of it afterwards: a
// hung alert must not hold the webhook run (and invite a redelivery).
const HANDOVER_ALERT_DEADLINE_MS = 5_000;

/** Labels are merged against the live list, never the webhook's old copy. */
export async function updateLabels(
  binding: ChatAutoReplyBinding,
  conversationId: number,
  change: { add?: readonly string[]; remove?: readonly string[] },
  options: { onlyIfAssistantOwns?: boolean } = {}
): Promise<boolean> {
  const live = await getConversationSnapshot(binding, conversationId);
  // The provider replaces the whole list, so without a live read a write
  // could silently drop someone else's label: skip it instead.
  if (!live) return false;
  // A person who took over meanwhile (their reply moved it out of pending)
  // keeps the conversation and its label.
  if (options.onlyIfAssistantOwns && live.status !== 'pending') return true;
  return setConversationLabels(binding, {
    conversationId,
    labels: mergeChatLabels(live.labels, change),
  });
}

/** True only while the conversation is still the assistant's (pending). */
export async function isStillPending(
  binding: ChatAutoReplyBinding,
  conversationId: number
): Promise<boolean> {
  const live = await getConversationSnapshot(binding, conversationId);
  return live?.status === 'pending';
}

/**
 * Moves the chat to a person, alerts the merchant and leaves the reason in a
 * private note. `customerMessage` replaces the standard handover words (Santa
 * saying an elf will pick the wish up); like them it is sent only once the
 * chat really is in the team's queue. `ifMoveFails` is sent instead when the
 * move fails: it must promise nothing.
 */
export async function handOver(
  binding: ChatAutoReplyBinding,
  event: ChatWebhookMessageCreated,
  reason: string,
  options: {
    customerMessage?: string;
    pushBody?: string;
    ifMoveFails?: string;
  } = {}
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
  if (!opened) {
    // A person may have taken the chat while the move was failing.
    if (
      options.ifMoveFails &&
      (await isStillPending(binding, conversationId))
    ) {
      await postAssistantMessage(binding, {
        conversationId,
        content: options.ifMoveFails,
      });
    }
    return 'failed';
  }
  // Alert the merchant as soon as the chat enters the person queue; DB applies
  // their alert level, and a slow/failed alert never blocks the reply/labels.
  const alertEvent = {
    merchantId: binding.merchantId,
    eventKey: `chat-handover-${event.account.id}-${event.id}`,
    conversationId,
    customerName: normalizeChatEventText(
      event.sender?.name,
      CHAT_EVENT_NAME_MAX_LENGTH
    ),
  };
  const alert = (
    options.pushBody
      ? alertMerchantOfHandover(alertEvent, { pushBody: options.pushBody })
      : alertMerchantOfHandover(alertEvent)
  ).catch(() => undefined);
  const told = await postAssistantMessage(binding, {
    conversationId,
    content: options.customerMessage || HANDOVER_MESSAGE,
  });
  // The chat is already the team's, so a retry would skip it: say so instead.
  await postAssistantMessage(binding, {
    conversationId,
    content: `Assistant handed this over: ${reason}.${told ? '' : ' The customer did not receive the handover message, so please reply to them.'}`,
    isPrivate: true,
  });
  await updateLabels(binding, conversationId, {
    add: [CHAT_LABEL_NEEDS_HUMAN],
    remove: [CHAT_LABEL_AI],
  });
  await withDeadline(alert, HANDOVER_ALERT_DEADLINE_MS, undefined);
  return 'handed_over';
}

export async function withDeadline<T>(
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
