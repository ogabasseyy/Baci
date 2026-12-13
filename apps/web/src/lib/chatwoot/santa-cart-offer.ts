import 'server-only';

import { SANTA_OFFER_LIFETIME_MS } from '@baci/shared/lib/santa-wish-offer';
import { loadSantaProductTerms } from '@/ai/chat-santa-offers';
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
import { findProductIdBySlug } from './find-product-id-by-slug';
import {
  getMerchantInboxConversation,
  providerGet,
} from './merchant-inbox-client';
import { PROVIDER_MESSAGE_PAGE_SIZE } from './merchant-inbox-provider-limits';
import { isDecemberInLagos, isSantaMerchantEnabled } from './santa-mode';
import {
  offerWithinSantaTerms,
  type SantaProductTerms,
} from './santa-price-terms';

/** Shorter than the widget's 12s add timeout, leaving room for the add. */
const LOOKUP_BUDGET_MS = 4_000;
const OUTGOING = 1;
/** 100 messages: far more than one shopper sends after a wish in a day. */
const MAX_MESSAGE_PAGES = 5;

function parseMessages(rows: readonly unknown[]) {
  return rows.flatMap((raw) => {
    const parsed = providerInboxMessageSchema.safeParse(raw);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * The chat's messages back to the start of the offer lifetime, newest page
 * first. `complete` is false when a page or a row on it could not be read.
 */
async function readRecentMessages(
  binding: ChatAutoReplyBinding,
  conversationId: number,
  now: number
) {
  const messages: ReturnType<typeof parseMessages> = [];
  let complete = true;
  let before: number | null = null;
  for (let page = 0; page < MAX_MESSAGE_PAGES; page += 1) {
    const path = `/conversations/${conversationId}/messages`;
    const response = before
      ? await providerGet(binding, path, { before: String(before) })
      : await providerGet(binding, path);
    const list = response.ok
      ? providerInboxMessageListSchema.safeParse(response.body)
      : null;
    if (!list?.success) {
      complete = false;
      break;
    }
    const parsed = parseMessages(list.data.payload);
    messages.push(...parsed);
    // A row that cannot be read could be the offer itself.
    if (parsed.length !== list.data.payload.length) {
      complete = false;
      break;
    }
    // A short page is the oldest one; past the lifetime nothing older counts.
    if (
      list.data.payload.length < PROVIDER_MESSAGE_PAGE_SIZE ||
      parsed.length === 0 ||
      parsed.some(
        (message) => now - message.created_at * 1000 > SANTA_OFFER_LIFETIME_MS
      )
    ) {
      break;
    }
    before = Math.min(...parsed.map((message) => message.id));
  }
  return { messages, complete };
}

/**
 * Every unexpired price the assistant offered, best first. The card's add
 * carries only the product, so the shopper gets the best price they were shown,
 * never a worse one than the card they tapped.
 */
function readOffers(
  messages: ReturnType<typeof parseMessages>,
  now: number
): ChatSantaOffer[] {
  const offers = messages
    // Only the assistant bot's public messages can carry an offer: a shopper's
    // or a staff member's message never does. Use the provider's issuance
    // time so January grace applies only to a still-valid December offer.
    .filter((message) => {
      const issuedAt = message.created_at * 1000;
      return (
        message.message_type === OUTGOING &&
        message.private !== true &&
        message.sender?.type === 'agent_bot' &&
        issuedAt <= now &&
        now - issuedAt <= SANTA_OFFER_LIFETIME_MS &&
        isDecemberInLagos(new Date(issuedAt))
      );
    })
    .flatMap((message) => {
      const attributes = message.content_attributes;
      if (!attributes || typeof attributes !== 'object') return [];
      const sent: unknown = Reflect.get(attributes, CHAT_SANTA_OFFERS_KEY);
      return Array.isArray(sent) ? sent : [];
    })
    .flatMap((candidate) => {
      const offer = chatSantaOfferSchema.safeParse(candidate);
      return offer.success ? [offer.data] : [];
    });
  return offers.sort((a, b) => a.grantedPrice - b.grantedPrice);
}

/**
 * A verified offer, `null` when none is owed, or why a possible offer cannot be
 * honoured so the shopper can be told.
 */
export type SantaCartOfferLookup =
  | ChatSantaOffer
  | 'unchecked'
  | 'no_longer_holds'
  | null;

async function lookup(input: {
  merchantId: string;
  conversationId: number;
  productSlug: string;
  now: Date;
}): Promise<SantaCartOfferLookup> {
  // Only a store with the assistant can have offered a Santa price.
  const binding = getChatAutoReplyBinding(input.merchantId);
  if (!binding) return null;
  const tenant = await resolveAgenticChatTenant();
  if (!tenant) return 'unchecked';
  if (
    !isSantaMerchantEnabled({
      merchantId: input.merchantId,
      santaTenantMerchantId: tenant.merchantId,
    })
  ) {
    return null;
  }
  // The inbox is the tenant boundary inside the chat engine.
  const owned = await getMerchantInboxConversation(
    binding,
    input.conversationId
  );
  if (!owned.ok) return owned.code === 'not_found' ? null : 'unchecked';
  const now = input.now.getTime();
  const { messages, complete } = await readRecentMessages(
    binding,
    input.conversationId,
    now
  );
  // With part of the chat unread a better price could be missed.
  if (!complete) return 'unchecked';
  const sent = readOffers(messages, now);
  if (sent.length === 0) return null;
  const productId = await findProductIdBySlug({
    merchantId: input.merchantId,
    slug: input.productSlug,
  });
  const offers = sent.filter((offer) => offer.productId === productId);
  // The message records what Santa said; today's price and limit decide.
  const terms = new Map<string, SantaProductTerms | null>();
  for (const offer of offers) {
    // A number shown in another currency is not a price in this one.
    if (offer.currency !== tenant.currencyCode) continue;
    // By id, so renaming a product does not cancel its offer.
    if (!terms.has(offer.productId)) {
      terms.set(
        offer.productId,
        await loadSantaProductTerms({
          merchantId: input.merchantId,
          priceNegotiationEnabled: tenant.priceNegotiationEnabled,
          currency: tenant.currencyCode,
          productId: offer.productId,
        })
      );
    }
    const today = terms.get(offer.productId);
    if (
      !today ||
      today.productId !== offer.productId ||
      today.slug !== input.productSlug
    ) {
      continue;
    }
    const verified = offerWithinSantaTerms(
      today,
      offer.grantedPrice,
      tenant.currencyCode
    );
    // At or below Santa's price already: nothing is owed.
    if (verified) {
      return verified.grantedPrice < verified.catalogPrice ? verified : null;
    }
  }
  return offers.length > 0 ? 'no_longer_holds' : null;
}

/**
 * The Santa price owed to an item being added from this chat, if any. With
 * Santa off it returns at once, so a chat add behaves exactly as before. A
 * failed lookup is `unchecked`: the add still goes ahead and the shopper is
 * told, so a promised price is never dropped in silence.
 */
export async function findSantaCartOffer(input: {
  merchantId: string;
  conversationId: number;
  productSlug: string;
  now?: Date;
}): Promise<SantaCartOfferLookup> {
  const now = input.now ?? new Date();
  // The wish opening applies to new offers. Honor still-valid offers already
  // sent, including a late 31 December offer with time left on 1 January.
  const offeredAt = isDecemberInLagos(now)
    ? now
    : new Date(now.getTime() - SANTA_OFFER_LIFETIME_MS);
  if (
    process.env.EKAETTE_CHATWOOT_SANTA_ENABLED !== 'true' ||
    !isDecemberInLagos(offeredAt)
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
    return 'unchecked';
  }
}
