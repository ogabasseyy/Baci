import 'server-only';

import { randomUUID } from 'node:crypto';
import { CHAT_REPLY_NOTIFICATION_CATEGORY } from '@baci/shared';
import { notifyMerchantWithStore } from '@/lib/expo-push-core';
import { createAnonClient } from '@/lib/supabase/anon';
import { CHAT_EVENT_SECRET_PATTERN } from './chat-event-intake';
import { markChatEventPushDispatch } from './chat-event-push-mark';
import {
  chatEventPushArgs,
  createChatEventPushStore,
} from './chat-event-push-store';
import { reminderCustomerName } from './chat-follow-up-reminder-name';

export type ChatEventPushInput = {
  directMessageId?: number;
  merchantId: string;
  eventKey: string;
  conversationId: number;
  customerName: string;
  preview: string;
  /**
   * An assistant handover and a due follow-up are worded and marked
   * differently. Default: message.
   */
  kind?: 'message' | 'handover' | 'follow_up';
};

export type ChatEventPushResult =
  /** `noDevices`: nothing to deliver to, so nothing reached the provider. */
  | { status: 'sent'; sent: number; failed: number; noDevices?: true }
  | { status: 'partial'; sent: number; failed: number }
  | {
      status: 'skipped';
      reason: 'not_configured' | 'already_claimed' | 'muted';
    }
  /** `nothingSent`: the push provably never reached the delivery provider. */
  | { status: 'failed'; nothingSent: boolean };

const HANDOVER_PUSH_BODY =
  'Your assistant passed this chat to you. Tap to reply.';
const FOLLOW_UP_PUSH_BODY = 'This chat is due for a follow-up. Tap to reply.';
const NAMELESS_MESSAGE_PUSH_BODY =
  'A customer sent you a message. Tap to reply.';

/**
 * Fixed wording per kind; only the bounded customer name and preview vary.
 * Worded like a messaging app: a message is titled with the customer's name
 * alone and its body is what they wrote. Anonymous visitor names such as
 * "withered-sun-554" never become a title.
 */
function pushContent(input: ChatEventPushInput) {
  const name = reminderCustomerName(input.customerName);
  if (input.kind === 'handover') {
    return {
      title: name
        ? `${name} is asking for you`
        : 'A customer is asking for you',
      body: HANDOVER_PUSH_BODY,
      data: {
        type: 'customer_message',
        conversation_id: input.conversationId,
        merchant_id: input.merchantId,
        handover: true,
      },
    };
  }
  if (input.kind === 'follow_up') {
    return {
      title: name ? `Check in with ${name}` : 'Time to follow up',
      body: FOLLOW_UP_PUSH_BODY,
      data: {
        type: 'customer_message',
        conversation_id: input.conversationId,
        merchant_id: input.merchantId,
        follow_up: true,
      },
    };
  }
  return {
    title: name || 'New message',
    body:
      input.preview ||
      (name ? 'Sent you a message. Tap to reply.' : NAMELESS_MESSAGE_PUSH_BODY),
    data: {
      type: 'customer_message',
      conversation_id: input.conversationId,
      merchant_id: input.merchantId,
    },
  };
}

/**
 * Pushes a "new customer message" (or, for an assistant handover, "needs a
 * person", or for a due follow-up "Follow up") notification to the store's merchant-app
 * devices for one notified chat event, unless the merchant turned chat push
 * alerts off. Best effort and at most once: the
 * database hands out a single claim per event, so a redelivered webhook
 * never pushes twice, and a failed push is not retried here (a caller may
 * retry only a failure that says `nothingSent`).
 *
 * Contract: call this only for an event the database just recorded as
 * `notified` (and not as a duplicate). The alert level is applied there: an
 * ordinary message is not recorded as notified at "handover only", and a
 * handover is notified at "all" and "handover only". The gate below honours
 * "off" only, so it must never be the sole thing deciding whether an
 * ordinary message pushes.
 */
export async function sendChatEventPush(
  input: ChatEventPushInput,
  env: NodeJS.ProcessEnv = process.env
): Promise<ChatEventPushResult> {
  const secret = env.EKAETTE_CHAT_EVENT_RPC_SECRET?.trim() ?? '';
  if (!CHAT_EVENT_SECRET_PATTERN.test(secret)) {
    return { status: 'skipped', reason: 'not_configured' };
  }
  const scope = {
    merchantId: input.merchantId,
    eventKey: input.eventKey,
    claim: randomUUID(),
  };
  // Set just before the first request to the delivery provider.
  let dispatched = false;
  try {
    const client = createAnonClient();
    // The merchant can mute chat pushes. An unreadable switch is treated as
    // on, so a store never silently misses customer messages.
    const preference = await client.rpc('get_chat_message_push_preference', {
      p_merchant_id: input.merchantId,
    });
    if (!preference.error && preference.data === false) {
      return { status: 'skipped', reason: 'muted' };
    }
    const claimed = await client.rpc(
      'chat_event_claim_push',
      chatEventPushArgs(secret, scope, 'claim')
    );
    if (claimed.error) return { status: 'failed', nothingSent: true };
    if (claimed.data !== true) {
      return { status: 'skipped', reason: 'already_claimed' };
    }
    const content = pushContent(input);
    const result = await notifyMerchantWithStore(
      createChatEventPushStore(client, secret, scope),
      input.merchantId,
      content.title,
      content.body,
      input.directMessageId
        ? { ...content.data, direct_message_id: input.directMessageId }
        : content.data,
      // Still the general channel: Expo does not show a push for an Android
      // channel the installed app has not created yet, so moving chat pushes to
      // a louder channel has to wait until the apps that create it are out.
      'general',
      {
        // The Reply box; apps that do not know the category show the plain push.
        categoryId: CHAT_REPLY_NOTIFICATION_CATEGORY,
        onDeliveryStart: async () => {
          // A follow-up first records that sending is beginning, so a run
          // stopped before this point can be retried safely. No record, no
          // send. At most once on purpose: a run killed after this record and
          // before the request loses the push rather than risk two.
          if (input.kind === 'follow_up') {
            await markChatEventPushDispatch(client, secret, scope);
          }
          dispatched = true;
        },
      }
    );
    // The delivery layer reports provider failures as counts and errors
    // instead of throwing, so the status has to be derived from them.
    const failed = Math.max(result.failed, result.errors.length > 0 ? 1 : 0);
    if (failed > 0) {
      return result.sent > 0
        ? { status: 'partial', sent: result.sent, failed }
        : { status: 'failed', nothingSent: !dispatched };
    }
    if (result.sent === 0 && !dispatched) {
      return { status: 'sent', sent: 0, failed: 0, noDevices: true };
    }
    return { status: 'sent', sent: result.sent, failed: 0 };
  } catch {
    return { status: 'failed', nothingSent: !dispatched };
  }
}
