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
import {
  type ChatAutoReplyBinding,
  getChatAutoReplyBinding,
} from './chat-auto-reply-config';
import {
  getMerchantInboxConversation,
  providerGet,
} from './merchant-inbox-client';
import { PROVIDER_MESSAGE_PAGE_SIZE } from './merchant-inbox-provider-limits';
import { isDecemberInLagos, isSantaModeActive } from './santa-mode';

const OFFER_LIFETIME_MS = 24 * 60 * 60 * 1000;
/** Shorter than the widget's 12s add timeout, leaving room for the add. */
const LOOKUP_BUDGET_MS = 4_000;
const OUTGOING = 1;
/** 100 messages: far more than one shopper sends after a wish in a day. */
const MAX_MESSAGE_PAGES = 5;
const MAX_PRICES_TO_CHECK = 3;

function parseMessages(rows: readonly unknown[]) {
  return rows.flatMap((raw) => {
    const parsed = providerInboxMessageSchema.safeParse(raw);
    return parsed.success ? [parsed.data] : [];
  });
}

/** The chat's messages back to the start of the offer lifetime, newest page first. */
async function readRecentMessages(
  binding: ChatAutoReplyBinding,
  conversationId: number,
  now: number
) {
  const messages: ReturnType<typeof parseMessages> = [];
  let before: number | null = null;
  for (let page = 0; page < MAX_MESSAGE_PAGES; page += 1) {
    const path = `/conversations/${conversationId}/messages`;
    const response = before
      ? await providerGet(binding, path, { before: String(before) })
      : await providerGet(binding, path);
    if (!response.ok) break;
    const list = providerInboxMessageListSchema.safeParse(response.body);
    if (!list.success) break;
    const parsed = parseMessages(list.data.payload);
    messages.push(...parsed);
    // A short page is the oldest one; past the lifetime nothing older counts.
    if (
      list.data.payload.length < PROVIDER_MESSAGE_PAGE_SIZE ||
      parsed.length === 0 ||
      parsed.some(
        (message) => now - message.created_at * 1000 > OFFER_LIFETIME_MS
      )
    ) {
      break;
    }
    before = Math.min(...parsed.map((message) => message.id));
  }
  return messages;
}

/**
 * Every unexpired price the assistant offered for this product, best first.
 * The card's add carries only the product, so the shopper gets the best price
 * they were shown, never a worse one than the card they tapped.
 */
function readOffers(
  messages: ReturnType<typeof parseMessages>,
  productSlug: string,
  now: number
): ChatSantaOffer[] {
  const offers = messages
    // Only the assistant bot's public messages can carry an offer: a shopper's
    // or a staff member's message never does.
    .filter(
      (message) =>
        message.message_type === OUTGOING &&
        message.private !== true &&
        message.sender?.type === 'agent_bot' &&
        now - message.created_at * 1000 <= OFFER_LIFETIME_MS
    )
    .flatMap((message) => {
      const attributes = message.content_attributes;
      if (!attributes || typeof attributes !== 'object') return [];
      const sent: unknown = Reflect.get(attributes, CHAT_SANTA_OFFERS_KEY);
      return Array.isArray(sent) ? sent : [];
    })
    .flatMap((candidate) => {
      const offer = chatSantaOfferSchema.safeParse(candidate);
      return offer.success && offer.data.slug === productSlug
        ? [offer.data]
        : [];
    });
  const byPrice = new Map(offers.map((offer) => [offer.grantedPrice, offer]));
  return [...byPrice.values()].sort((a, b) => a.grantedPrice - b.grantedPrice);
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
  const now = input.now.getTime();
  const messages = await readRecentMessages(binding, input.conversationId, now);
  const offers = readOffers(messages, input.productSlug, now);
  for (const offer of offers.slice(0, MAX_PRICES_TO_CHECK)) {
    // The message records what Santa said; today's price and ceiling decide.
    const verified = await verifySantaOffer({
      merchantId: input.merchantId,
      priceNegotiationEnabled: tenant.priceNegotiationEnabled,
      currency: tenant.currencyCode,
      productName: offer.name,
      grantedPrice: offer.grantedPrice,
    });
    if (
      verified &&
      verified.productId === offer.productId &&
      verified.slug === input.productSlug &&
      verified.grantedPrice < verified.catalogPrice
    ) {
      return verified;
    }
  }
  return null;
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
