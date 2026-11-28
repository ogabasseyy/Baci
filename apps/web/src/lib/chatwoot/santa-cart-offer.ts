import 'server-only';

import { verifySantaOffer } from '@/ai/chat-santa-offers';
import { withTimeout } from '@/app/api/chat/route-helpers';
import { resolveAgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import {
  CHAT_SANTA_OFFERS_KEY,
  type ChatSantaOffer,
  chatSantaOfferSchema,
} from '@/schemas/chat-santa-offer';
import {
  providerInboxMessageListSchema,
  providerInboxMessageSchema,
} from '@/schemas/merchant-inbox';
import { getChatAutoReplyBinding } from './chat-auto-reply-config';
import {
  getMerchantInboxConversation,
  providerGet,
} from './merchant-inbox-client';
import { isDecemberInLagos, isSantaModeActive } from './santa-mode';

const OFFER_LIFETIME_MS = 24 * 60 * 60 * 1000;
/** Shorter than the widget's 12s add timeout, leaving room for the add. */
const LOOKUP_BUDGET_MS = 4_000;
const OUTGOING = 1;

/** The newest offer for this product that the assistant itself sent. */
function readLatestOffer(
  rows: readonly unknown[],
  productSlug: string,
  now: number
): ChatSantaOffer | null {
  const sent = rows
    .flatMap((raw) => {
      const parsed = providerInboxMessageSchema.safeParse(raw);
      return parsed.success ? [parsed.data] : [];
    })
    // Only the assistant bot's public messages can carry an offer: a shopper's
    // or a staff member's message never does.
    .filter(
      (message) =>
        message.message_type === OUTGOING &&
        message.private !== true &&
        message.sender?.type === 'agent_bot' &&
        now - message.created_at * 1000 <= OFFER_LIFETIME_MS
    )
    .sort((a, b) => b.created_at - a.created_at || b.id - a.id);
  for (const message of sent) {
    const attributes = message.content_attributes;
    if (!attributes || typeof attributes !== 'object') continue;
    const offers: unknown = Reflect.get(attributes, CHAT_SANTA_OFFERS_KEY);
    if (!Array.isArray(offers)) continue;
    for (const candidate of offers) {
      const offer = chatSantaOfferSchema.safeParse(candidate);
      if (offer.success && offer.data.slug === productSlug) return offer.data;
    }
  }
  return null;
}

async function lookup(input: {
  merchantId: string;
  conversationId: number;
  productSlug: string;
  now: Date;
}): Promise<ChatSantaOffer | null> {
  const tenant = await resolveAgenticChatTenant();
  if (
    !tenant ||
    !isSantaModeActive({
      merchantId: input.merchantId,
      santaTenantMerchantId: tenant.merchantId,
      now: input.now,
    })
  ) {
    return null;
  }
  const binding = getChatAutoReplyBinding(input.merchantId);
  if (!binding) return null;
  // The inbox is the tenant boundary inside the chat engine.
  const owned = await getMerchantInboxConversation(
    binding,
    input.conversationId
  );
  if (!owned.ok) return null;
  const response = await providerGet(
    binding,
    `/conversations/${input.conversationId}/messages`
  );
  if (!response.ok) return null;
  const list = providerInboxMessageListSchema.safeParse(response.body);
  if (!list.success) return null;
  const offer = readLatestOffer(
    list.data.payload,
    input.productSlug,
    input.now.getTime()
  );
  if (!offer) return null;
  // The message records what Santa said; today's price and ceiling decide.
  const verified = await verifySantaOffer({
    merchantId: input.merchantId,
    priceNegotiationEnabled: tenant.priceNegotiationEnabled,
    currency: tenant.currencyCode,
    productName: offer.name,
    grantedPrice: offer.grantedPrice,
  });
  return verified &&
    verified.productId === offer.productId &&
    verified.slug === input.productSlug &&
    verified.grantedPrice < verified.catalogPrice
    ? verified
    : null;
}

/**
 * The Santa price owed to an item being added from this chat, if any. With
 * Santa off it returns at once, so a chat add behaves exactly as before; a
 * failed lookup also returns null and the item is added at the normal price.
 */
export async function findSantaCartOffer(input: {
  merchantId: string;
  conversationId: number;
  productSlug: string;
  now?: Date;
}): Promise<ChatSantaOffer | null> {
  const now = input.now ?? new Date();
  if (
    process.env.EKAETTE_CHATWOOT_SANTA_ENABLED !== 'true' ||
    !isDecemberInLagos(now)
  ) {
    return null;
  }
  try {
    return await withTimeout(
      lookup({ ...input, now }),
      LOOKUP_BUDGET_MS,
      'Santa cart offer lookup timed out'
    );
  } catch {
    console.error('[santa-cart-offer] lookup failed', {
      conversationId: input.conversationId,
    });
    return null;
  }
}
