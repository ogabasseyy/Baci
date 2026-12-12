import {
  CHAT_AUTO_REPLY_MIN_CONFIDENCE,
  type ChatAutoReply,
} from '@/schemas/chat-auto-reply';
import type { ChatWebhookMessageCreated } from '@/schemas/chat-webhook';

export type ChatAutoReplyDecision =
  | { action: 'reply' }
  | {
      action: 'handover';
      reason: 'customer_sent_attachment';
    }
  | { action: 'skip'; reason: 'not_pending' | 'empty' };

/**
 * Whether the assistant should answer a customer message. The provider's
 * conversation status is the switch: only a `pending` conversation belongs to
 * the assistant, and a person's reply moves it to `open`, so the assistant
 * never talks over staff.
 */
export function decideChatAutoReply(
  event: Pick<
    ChatWebhookMessageCreated,
    'content' | 'conversation' | 'attachments'
  >
): ChatAutoReplyDecision {
  if (event.conversation.status !== 'pending') {
    return { action: 'skip', reason: 'not_pending' };
  }
  const text = (event.content ?? '').trim();
  // A picture or voice note (captioned or not) carries something the
  // assistant cannot read: a person must look at it, or the customer would
  // get an answer about the wrong thing, or wait with nobody queued.
  if (event.attachments?.length) {
    return { action: 'handover', reason: 'customer_sent_attachment' };
  }
  if (!text) return { action: 'skip', reason: 'empty' };
  return { action: 'reply' };
}

/** A visible reply written by staff (not the assistant, not a private note). */
export function isMerchantReply(
  event: Pick<
    ChatWebhookMessageCreated,
    | 'message_type'
    | 'private'
    | 'sender'
    | 'content_attributes'
    | 'additional_attributes'
  >
): boolean {
  // Automation rules and campaigns send as a user too; like the provider's
  // own "human response" check, they are not a person taking over.
  const automated =
    event.content_attributes?.automation_rule_id != null ||
    event.additional_attributes?.campaign_id != null;
  return (
    event.message_type === 'outgoing' &&
    event.private !== true &&
    event.sender?.type === 'user' &&
    !automated
  );
}

export function needsHandover(draft: ChatAutoReply): string | null {
  if (draft.needsHuman) return 'the question needs a person';
  if (draft.confidence < CHAT_AUTO_REPLY_MIN_CONFIDENCE) {
    return 'the assistant was not confident enough';
  }
  return null;
}
