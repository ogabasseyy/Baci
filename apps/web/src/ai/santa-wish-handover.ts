import type { SantaVerifiedAnswer } from '@/ai/chat-santa-offers';
import {
  SANTA_GRANTED_FALLBACK_TEXT,
  SANTA_NO_DEAL_REPLY,
} from '@/ai/chat-santa-offers';
import {
  containsSantaMoneyTalk,
  mentionsSantaDealTerms,
  santaAcceptsADeal,
  santaNamesOutsideCompany,
  santaPromisesAPerson,
} from '@/ai/santa-money-rule';
import {
  fillSantaPricePlaceholders,
  unknownSantaPricePlaceholders,
} from '@/ai/santa-price-placeholders';
import {
  messageNamesProduct,
  shopperAmounts,
  withoutForeignAmounts,
} from '@/ai/santa-shopper-offer';
import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';

/** Santa's words when a wish goes to a person (an "elf"). No price, no time. */
export const SANTA_ELF_HANDOVER_REPLY =
  "Ho ho ho! I'm passing your wish to one of my elves at the workshop. They'll pick it up right here in this chat.";

/** Used when the chat could not be moved to a person: it promises nothing. */
export const SANTA_NEUTRAL_REPLY =
  'Ho ho ho! Thank you for sharing your wish with Santa. Tell me a little more about what you would like.';

/**
 * What the team reads when Santa passes a wish on. Never a cost or a discount
 * limit: the shopper's offer, the store-checked and usual prices, and why.
 */
export type SantaHandover = {
  reason: string;
  currency: string;
  productName?: string;
  shopperOffer?: number;
  checkedPrice?: number;
  catalogPrice?: number;
};

export type SantaWishReply = {
  reply: string;
  offers: ChatSantaOffer[];
  handover?: SantaHandover;
};

/** Why Santa's own words cannot be sent, or null when they are fine. */
function wordsProblem(
  draft: string,
  offers: readonly ChatSantaOffer[],
  shopperOffered: boolean
) {
  // Accepting a money offer is only safe with a checked cart line behind it.
  if (offers.length === 0 && shopperOffered && santaAcceptsADeal(draft)) {
    return "Santa's reply accepted a deal the store did not check";
  }
  if (unknownSantaPricePlaceholders(draft, offers).length > 0) {
    return "Santa's reply used a price the store did not check";
  }
  if (containsSantaMoneyTalk(draft)) {
    return "Santa's reply mentioned money the store did not check";
  }
  if (mentionsSantaDealTerms(draft)) {
    return "Santa's reply talked about a discount or paying in parts";
  }
  if (santaNamesOutsideCompany(draft)) {
    return "Santa's reply named an outside company";
  }
  if (santaPromisesAPerson(draft)) {
    return "Santa's reply promised that a person would look";
  }
  return null;
}

/**
 * The reply the shopper gets. Santa's words go out only when they pass the
 * store's rules, with each `{{PRICE:<name>}}` filled from that product's
 * checked offer. Otherwise, and whenever the shopper asked for the team, the
 * wish goes to a person and Santa says an elf will pick it up: unchecked words
 * are never sent, and the team is told nothing has been agreed.
 */
export function decideSantaWishReply(input: {
  verified: SantaVerifiedAnswer;
  shopperMessage: string;
  currency: string;
}): SantaWishReply {
  const { verified } = input;
  if (verified.dropped) return { reply: SANTA_NO_DEAL_REPLY, offers: [] };
  if (verified.teamRequest) {
    return {
      reply: SANTA_ELF_HANDOVER_REPLY,
      offers: [],
      handover: {
        reason: 'the shopper asked Santa to check a lower price with the team',
        currency: verified.teamRequest.currency,
        productName: verified.teamRequest.productName,
        shopperOffer: verified.teamRequest.offeredPrice,
        catalogPrice: verified.teamRequest.catalogPrice,
      },
    };
  }
  const draft =
    verified.reply ||
    (verified.offers.length > 0 ? SANTA_GRANTED_FALLBACK_TEXT : '');
  // Only amounts in the store's own currency are the shopper's offer.
  const shopperText = withoutForeignAmounts(
    input.shopperMessage,
    input.currency
  );
  const problem = draft
    ? wordsProblem(
        draft,
        verified.offers,
        shopperAmounts(shopperText).length > 0
      )
    : null;
  if (!problem) {
    return {
      reply: fillSantaPricePlaceholders(draft, verified.offers),
      offers: verified.offers,
    };
  }
  // The product the shopper priced, only when that is clear.
  const named = verified.offers.filter((candidate) =>
    messageNamesProduct(input.shopperMessage, candidate.name)
  );
  const offer =
    named.length === 1
      ? named[0]
      : verified.offers.length === 1
        ? verified.offers[0]
        : undefined;
  const [shopperOffer] = shopperAmounts(shopperText, offer?.name ?? '');
  return {
    reply: SANTA_ELF_HANDOVER_REPLY,
    offers: [],
    handover: {
      reason: problem,
      currency: offer?.currency ?? input.currency,
      ...(offer
        ? {
            productName: offer.name,
            checkedPrice: offer.grantedPrice,
            catalogPrice: offer.catalogPrice,
          }
        : {}),
      ...(shopperOffer ? { shopperOffer } : {}),
    },
  };
}
