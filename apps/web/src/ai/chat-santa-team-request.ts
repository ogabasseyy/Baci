import { isSantaGrantedPriceWithinCeiling } from '@baci/shared/lib';
import {
  type SantaProductTerms,
  santaMinorUnits,
} from '@/lib/chatwoot/santa-price-terms';

/**
 * Santa may ask the store's team to look at a wish it cannot approve itself:
 *
 *   ACTION:ASK_TEAM|PRODUCT:<exact catalog name>|PRICE:<shopper's offer>
 *
 * The store checks the product's live terms and the number, then hands the chat to a person
 * with the wish in a private note. Nothing is granted by this line.
 */
const TEAM_REQUEST_SOURCE = String.raw`ACTION:ASK_TEAM\|PRODUCT:((?:(?!ACTION:).)+?)\|PRICE:\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?![\d,])(?:\s*([A-Z]{3})\b)?[.,!?;:]*`;
const TEAM_REQUEST_GLOBAL = new RegExp(TEAM_REQUEST_SOURCE, 'gi');

export type SantaTeamRequest = {
  productName: string;
  offeredPrice: number;
  catalogPrice: number;
  currency: string;
};

export function parseSantaTeamRequests(
  text: string
): { productName: string; price: number; currency?: string }[] {
  return Array.from(text.matchAll(TEAM_REQUEST_GLOBAL)).map((match) => ({
    productName: (match[1] ?? '').trim(),
    price: Number.parseFloat((match[2] ?? '').replace(/,/g, '')),
    ...(match[3] ? { currency: match[3].toUpperCase() } : {}),
  }));
}

/**
 * The fixed line the shopper sees with every team request, so the shopper
 * and the merchant always read the same product and price.
 */
export function santaTeamRequestLine(request: SantaTeamRequest): string {
  const price = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: request.currency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(request.offeredPrice);
  return `Wish sent to the team: ${request.productName} at ${price}.`;
}

export function stripSantaTeamRequests(text: string): string {
  return text
    .replace(TEAM_REQUEST_GLOBAL, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
}

/**
 * The request as the team will read it, from the product's live terms, or
 * null when the offer is not a real amount below what Santa may approve
 * itself (Santa grants those directly; no person is needed).
 */
export function teamRequestFromTerms(
  terms: SantaProductTerms,
  price: number,
  currency: string
): SantaTeamRequest | null {
  if (!Number.isFinite(price)) return null;
  // The same minor units every note, push and reply shows.
  const shown = santaMinorUnits(price) / 100;
  if (!(shown > 0)) return null;
  if (
    shown >= terms.catalogPrice ||
    isSantaGrantedPriceWithinCeiling(
      terms.catalogPrice,
      shown,
      terms.maxDiscountPercentage
    )
  ) {
    return null;
  }
  return {
    productName: terms.name,
    offeredPrice: shown,
    catalogPrice: terms.catalogPrice,
    currency,
  };
}

/**
 * Santa may ask the team only when the shopper asked for that or agreed to
 * it in this message ("yes", "please check", "ask your boss"). A bare low
 * offer is answered by Santa, never escalated on the model's word alone.
 */
const TEAM_REQUEST_CONSENT =
  /\b(?:yes|yeah|yep|yea|ok(?:ay)?|sure|please|pls|abeg|ask|check|team|manager|boss|human|person|someone|chief|elves?|go ahead)\b/i;

/** "please don't ask the team", "no need to check": a refusal, not a yes. */
const TEAM_REQUEST_REFUSAL =
  /\b(?:don'?t|do not|no need|not|never|stop|without|no)\b(?:\s+[\w']+){0,3}?\s+(?:ask|check|involve|team|escalat\w*|human|person|manager|boss|anyone|someone)\b/i;

export function shopperAskedForTeam(message: string | undefined): boolean {
  const text = message ?? '';
  return TEAM_REQUEST_CONSENT.test(text) && !TEAM_REQUEST_REFUSAL.test(text);
}

const UNITS = String.raw`GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?|pro|max|plus|ultra|mini`;
/** An amount that reads as money: a currency, 3+ digits or separators, or "k". */
const SHOPPER_AMOUNT = new RegExp(
  String.raw`(?:₦|\bNGN\s?|\bnaira\s?)\s?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)|\b((?:\d{1,3}(?:,\d{3})+|\d{3,})(?:\.\d+)?)\s?(k\b)?(?!\s?(?:${UNITS})\b)|\b(\d{1,2}(?:\.\d+)?)\s?k\b|\b(?:pay|offer|budget|give|have|for|at|only)\s+(?:is\s+)?(\d{1,2}(?:\.\d+)?)\b(?![\w%]|[.,]\d)`,
  'gi'
);

/**
 * True when one of the shopper's own messages offered this amount ("70,000",
 * "₦70000", "70k", "I can give 50"), so the team is never sent a number the
 * model invented. Numbers inside the product's name ("iPhone 13") and
 * specifications ("256 GB") are not offers.
 */
export function shopperOfferedAmount(
  messages: readonly string[],
  amount: number,
  productName: string
): boolean {
  const wanted = santaMinorUnits(amount);
  const name = new RegExp(
    productName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    'gi'
  );
  return messages.some((message) =>
    Array.from(message.replace(name, ' ').matchAll(SHOPPER_AMOUNT)).some(
      (match) => {
        const kilo = match[3] || match[4];
        const raw = match[1] ?? match[2] ?? match[4] ?? match[5] ?? '';
        const value =
          Number.parseFloat(raw.replace(/,/g, '')) * (kilo ? 1000 : 1);
        return Number.isFinite(value) && santaMinorUnits(value) === wanted;
      }
    )
  );
}
