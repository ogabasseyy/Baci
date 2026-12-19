import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import 'server-only';
import type { ChatAutoReplyOutcome } from './chat-auto-reply';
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
import { withChatDeadline } from './with-chat-deadline';

const HANDOVER_MESSAGE =
  "Thanks for your message. I'm passing this to our team, and someone will reply here shortly.";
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
  return (
    (await getConversationSnapshot(binding, conversationId))?.status ===
    'pending'
  );
}

async function transferToStaff(
  binding: ChatAutoReplyBinding,
  conversationId: number,
  reason: string,
  eventKey: string,
  name?: string | null,
  shoppingState?: ShoppingState
): Promise<ChatAutoReplyOutcome> {
  if (!(await isStillPending(binding, conversationId))) return 'skipped';
  // Only acknowledge a transfer after Chatwoot accepts the status change.
  const opened = await setConversationStatus(binding, {
    conversationId,
    status: 'open',
  });
  if (!opened) return 'failed';
  // Alert the merchant as soon as the chat enters the person queue; DB applies
  // their alert level, and a slow/failed alert never blocks the reply/labels.
  const alert = alertMerchantOfHandover({
    merchantId: binding.merchantId,
    eventKey,
    conversationId,
    customerName: normalizeChatEventText(name, CHAT_EVENT_NAME_MAX_LENGTH),
  }).catch(() => undefined);
  await postAssistantMessage(binding, {
    conversationId,
    content: HANDOVER_MESSAGE,
    ...(shoppingState?.checkpoint
      ? { contentAttributes: { ekaette_shopping_state: shoppingState } }
      : {}),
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
  await withChatDeadline(alert, HANDOVER_ALERT_DEADLINE_MS, undefined);
  return 'handed_over';
}

export const chatConversationOwnership = {
  transferToStaff,
  isStillPending,
  updateLabels,
};
