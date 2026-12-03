import 'server-only';

import { z } from 'zod';
import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';
import type { ChatSuggestion } from '@/schemas/chat-auto-reply';
import type { ChatAutoReplyBinding } from './chat-auto-reply-config';

const REQUEST_TIMEOUT_MS = 5_000;

/** The HTTP status, or null when the request never completed. */
async function providerPostStatus(
  binding: ChatAutoReplyBinding,
  path: string,
  token: string,
  body: Record<string, unknown>
): Promise<number | null> {
  const url = new URL(
    `/api/v1/accounts/${binding.accountId}${path}`,
    binding.apiOrigin
  );
  try {
    const response = await fetch(url, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        api_access_token: token,
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      // Status only: never the token, message text or response body.
      console.error('[chat-auto-reply] provider request failed', {
        status: response.status,
        path: path.replace(/\/\d+/g, '/:id'),
      });
    }
    return response.status;
  } catch {
    console.error('[chat-auto-reply] provider request failed', {
      status: null,
      path: path.replace(/\/\d+/g, '/:id'),
    });
    return null;
  }
}

const isOk = (status: number | null) =>
  status !== null && status >= 200 && status < 300;

async function providerPost(
  binding: ChatAutoReplyBinding,
  path: string,
  token: string,
  body: Record<string, unknown>
): Promise<boolean> {
  return isOk(await providerPostStatus(binding, path, token, body));
}

/** The bot credential was refused and there is another one to try. */
const botRefused = (binding: ChatAutoReplyBinding, status: number | null) =>
  (status === 401 || status === 403) &&
  binding.apiAccessToken !== binding.botApiAccessToken;

/**
 * Posts as the assistant bot: a public reply, or a private staff note. A note
 * the bot is refused is written with the agent credential, so a warning that
 * the bot could not reply still reaches the team. Customers are never spoken
 * to with it.
 */
export async function postAssistantMessage(
  binding: ChatAutoReplyBinding,
  input: {
    conversationId: number;
    content: string;
    isPrivate?: boolean;
    contentAttributes?: Record<string, unknown>;
    cards?: readonly ChatAutoReplyProduct[];
    cartAction?: {
      for_message_id: number;
      slug: string;
      options: readonly { axis: string; value: string }[];
    };
    checkoutName?: {
      for_message_id: number;
      firstName: string;
      lastName: string;
    };
    followUps?: { for_message_id: number; actions: readonly ChatSuggestion[] };
  }
): Promise<boolean> {
  const path = `/conversations/${input.conversationId}/messages`;
  const message = {
    content: input.content,
    message_type: 'outgoing',
    private: input.isPrivate === true,
    ...(input.cards?.length
      ? {
          content_type: 'cards',
          content_attributes: {
            ...(input.contentAttributes ?? {}),
            ...(input.cards.some((card) => card.initialProduct)
              ? {
                  ekaette_product_options: {
                    prepared_at: Date.now(),
                    products: input.cards.flatMap((card) =>
                      card.initialProduct ? [card.initialProduct] : []
                    ),
                  },
                }
              : {}),
            ...(input.cartAction
              ? { ekaette_cart_action: input.cartAction }
              : {}),
            items: input.cards.map((card) => ({
              title: card.name,
              ...(card.imageUrl ? { media_url: card.imageUrl } : {}),
              description: [card.brand ?? '', card.priceLabel ?? ''].join('\n'),
              actions: [
                ...(card.productPath
                  ? [
                      {
                        type: 'link',
                        text: 'View product',
                        uri: card.productPath,
                        payload: 'baci-storefront-product',
                      },
                    ]
                  : []),
                ...(card.storefrontOnly
                  ? []
                  : [
                      {
                        type: 'postback',
                        text: 'Options',
                        payload: `product:${card.slug}`,
                      },
                    ]),
              ],
            })),
          },
        }
      : input.contentAttributes || input.followUps || input.checkoutName
        ? {
            content_attributes: {
              ...(input.contentAttributes ?? {}),
              ...(input.followUps
                ? { ekaette_follow_ups: input.followUps }
                : {}),
              ...(input.checkoutName
                ? { ekaette_checkout_name: input.checkoutName }
                : {}),
            },
          }
        : {}),
  };
  const status = await providerPostStatus(
    binding,
    path,
    binding.botApiAccessToken,
    message
  );
  if (isOk(status)) return true;
  return input.isPrivate && botRefused(binding, status)
    ? providerPost(binding, path, binding.apiAccessToken, message)
    : false;
}

/** Moves a conversation to a person's queue (`open`) or back (`pending`). */
export async function setConversationStatus(
  binding: ChatAutoReplyBinding,
  input: { conversationId: number; status: 'open' | 'pending' }
): Promise<boolean> {
  const path = `/conversations/${input.conversationId}/toggle_status`;
  const body = { status: input.status };
  const status = await providerPostStatus(
    binding,
    path,
    binding.botApiAccessToken,
    body
  );
  if (isOk(status)) return true;
  if (botRefused(binding, status)) {
    return providerPost(binding, path, binding.apiAccessToken, body);
  }
  return false;
}

/** Replaces the conversation's whole label list (merge before calling). */
export function setConversationLabels(
  binding: ChatAutoReplyBinding,
  input: { conversationId: number; labels: string[] }
): Promise<boolean> {
  return providerPost(
    binding,
    `/conversations/${input.conversationId}/labels`,
    binding.apiAccessToken,
    { labels: input.labels }
  );
}

const conversationSnapshotSchema = z.object({
  status: z.string(),
  labels: z.array(z.string()).max(50).default([]),
});

export type ConversationSnapshot = { status: string; labels: string[] };

/**
 * The conversation's live status and labels. A webhook snapshot can be stale
 * by the time the assistant acts, so decisions that must not talk over a
 * person or drop a label read this first. Null when it cannot be read.
 */
export async function getConversationSnapshot(
  binding: ChatAutoReplyBinding,
  conversationId: number
): Promise<ConversationSnapshot | null> {
  const path = `/conversations/${conversationId}`;
  const url = new URL(
    `/api/v1/accounts/${binding.accountId}${path}`,
    binding.apiOrigin
  );
  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        api_access_token: binding.apiAccessToken,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error('[chat-auto-reply] provider request failed', {
        status: response.status,
        path: '/conversations/:id',
      });
      return null;
    }
    const parsed = conversationSnapshotSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : null;
  } catch {
    console.error('[chat-auto-reply] provider request failed', {
      status: null,
      path: '/conversations/:id',
    });
    return null;
  }
}
