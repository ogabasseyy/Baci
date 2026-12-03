import type { SantaVerifiedAnswer } from '@/ai/chat-santa-offers';
import { SANTA_GRANTED_FALLBACK_TEXT } from '@/ai/chat-santa-offers';
import { withoutListedModelNumbers } from '@/ai/santa-listed-products';
import {
  containsSantaMoneyTalk,
  mentionsSantaDealTerms,
} from '@/ai/santa-money-rule';
import {
  shopperAmounts,
  withoutForeignAmounts,
} from '@/ai/santa-shopper-offer';
import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';

/** Santa's words when a wish goes to a person (an "elf"). No price, no time. */
export const SANTA_ELF_HANDOVER_REPLY =
  "Ho ho ho! I'm passing your wish to one of my elves at the workshop. They'll pick it up right here in this chat.";

/**
 * Santa's only words when no price was checked and nobody has to look. Also
 * used when the chat could not be moved to a person: it promises nothing.
 */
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
  /** An amount the shopper wrote: it may be an offer or a quoted price. */
  shopperOffer?: number;
  checkedPrice?: number;
  catalogPrice?: number;
};

export type SantaWishReply = {
  reply: string;
  offers: ChatSantaOffer[];
  handover?: SantaHandover;
};

/** "I won't pay 70k", "70k is too much": the amount is not an offer. */
const REFUSES =
  /\b(?:won['’]?t|will not|can['’]?t|cannot|not|never|no way|refuse[sd]?|don['’]?t|wouldn['’]?t|isn['’]?t|too (?:much|expensive|high|dear|costly))\b/i;

/**
 * The reply the shopper gets (owner's choice): always a store-written line,
 * never Santa's own words, so nothing Santa writes can agree a price or
 * promise a person. A store-checked cart line goes out with the "granted"
 * line. Without one, a person (an "elf") takes the wish when a grant was
 * refused, Santa asked for one, the shopper mentioned money, a discount or
 * paying in parts anywhere in the chat, or the chat could not be read in full. Listed model numbers
 * ("Nokia 3310") are not money. The team is told nothing has been agreed.
 */
export function decideSantaWishReply(input: {
  verified: SantaVerifiedAnswer;
  /** Every shopper message the code can see, the current one last. */
  shopperMessages: readonly string[];
  /** False when the earlier chat could not be read in full. */
  historyComplete: boolean;
  currency: string;
  /** Listed product names, so their model numbers are not read as money. */
  catalogNames?: readonly string[];
}): SantaWishReply {
  const { verified } = input;
  const unnumbered = (text: string) =>
    withoutListedModelNumbers(text, input.catalogNames ?? []);
  const shopperMessages = input.shopperMessages.map(unnumbered);
  const offers = verified.dropped ? [] : verified.offers;
  // Only money in the store's own currency counts as the shopper's offer;
  // any money at all still means a person should look.
  const moneyInChat = shopperMessages.some(containsSantaMoneyTalk);
  const handover = (reason: string): SantaWishReply => {
    const [offer] = offers;
    const productName = offer?.name ?? verified.productHint;
    // Beside a product, only the current message's amount: an earlier one
    // may have been offered for another product. With no product, the
    // newest amount the shopper wrote.
    const messages = productName
      ? shopperMessages.slice(-1)
      : [...shopperMessages].reverse();
    // Several different amounts in one message: the team is told none
    // rather than a guess.
    // A refused amount is no offer either.
    const latest = messages
      .map((message) => ({
        message,
        amounts: new Set(
          shopperAmounts(
            withoutForeignAmounts(message, input.currency),
            productName ?? ''
          )
        ),
      }))
      .find(({ amounts }) => amounts.size > 0);
    const [shopperOffer] =
      latest?.amounts.size === 1 && !REFUSES.test(latest.message)
        ? latest.amounts
        : [];
    return {
      reply: SANTA_ELF_HANDOVER_REPLY,
      offers: [],
      handover: {
        reason,
        currency: offer?.currency ?? input.currency,
        ...(productName ? { productName } : {}),
        ...(shopperOffer ? { shopperOffer } : {}),
        ...(offer
          ? {
              checkedPrice: offer.grantedPrice,
              catalogPrice: offer.catalogPrice,
            }
          : {}),
      },
    };
  };

  if (offers.length > 0) {
    return { reply: SANTA_GRANTED_FALLBACK_TEXT, offers };
  }
  if (verified.dropped) {
    return handover('Santa tried to agree a price the store would not honour');
  }
  if (verified.askedTeam) {
    return handover('Santa asked for a person to look at the wish');
  }
  if (moneyInChat) {
    return handover(
      'the shopper mentioned money and Santa has no store-checked price for it'
    );
  }
  if (shopperMessages.some(mentionsSantaDealTerms)) {
    return handover('the shopper asked about a discount or paying in parts');
  }
  if (!input.historyComplete) {
    return handover('the earlier chat could not be read in full');
  }
  return { reply: SANTA_NEUTRAL_REPLY, offers: [] };
}
