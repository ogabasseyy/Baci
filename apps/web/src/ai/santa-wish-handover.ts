import type { SantaVerifiedAnswer } from '@/ai/chat-santa-offers';
import { SANTA_GRANTED_FALLBACK_TEXT } from '@/ai/chat-santa-offers';
import { withoutListedModelNumbers } from '@/ai/santa-listed-products';
import {
  containsSantaMoneyTalk,
  mentionsSantaDealTerms,
  santaAcceptsADeal,
  santaAgreesASale,
  santaNamesOutsideCompany,
  santaPromisesAPerson,
  santaRevealsStoreCosts,
  santaTypesANumber,
} from '@/ai/santa-money-rule';
import {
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

/** "I won't pay 70k", "70k is too much": the amount is not an offer. */
const REFUSES =
  /\b(?:won['’]?t|will not|can['’]?t|cannot|not|never|no way|refuse[sd]?|don['’]?t|wouldn['’]?t|isn['’]?t|too (?:much|expensive|high|dear|costly))\b/i;

/** Why Santa's own words cannot be sent, or null when they are fine. */
function wordsProblem(draft: string): string | null {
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
  if (santaRevealsStoreCosts(draft)) {
    return "Santa's reply talked about the store's costs or lowest price";
  }
  return null;
}

/**
 * The reply the shopper gets. The rule (owner's choice): once the shopper has
 * mentioned money anywhere in the chat the code can see, Santa's own words go
 * out only beside a store-checked cart line; otherwise a person (an "elf")
 * takes the wish. Wishes with no money keep Santa's words, which still must
 * name no money, deal, outside company or person, and never agree a sale.
 * When the earlier chat is unknown (unread or cut short), "granted" goes to a
 * person too, since an offer could sit in the unread part. Listed model
 * numbers ("Nokia 3310") are not money. Unchecked words are never sent; the
 * team is told nothing has been agreed.
 */
export function decideSantaWishReply(input: {
  verified: SantaVerifiedAnswer;
  /** Every shopper message the code can see, the current one last. */
  shopperMessages: readonly string[];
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
    const draft = verified.reply || SANTA_GRANTED_FALLBACK_TEXT;
    const problem = wordsProblem(unnumbered(draft));
    if (problem) return handover(problem);
    // The grant stands; words with a number of their own are swapped for the
    // store's, so nothing sits beside the price line that could contradict it.
    const names = offers.map((offer) => offer.name);
    return {
      reply: santaTypesANumber(unnumbered(draft), names)
        ? SANTA_GRANTED_FALLBACK_TEXT
        : draft,
      offers,
    };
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
  const draft = verified.reply || SANTA_NEUTRAL_REPLY;
  const problem =
    wordsProblem(unnumbered(draft)) ??
    (santaAgreesASale(draft)
      ? "Santa's reply agreed a sale the store has not checked"
      : !input.historyComplete && santaAcceptsADeal(draft)
        ? "Santa's reply accepted something and the earlier chat could not be read in full"
        : null);
  return problem ? handover(problem) : { reply: draft, offers: [] };
}
