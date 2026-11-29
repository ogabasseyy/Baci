import {
  CHAT_SANTA_MAX_NAME_LENGTH,
  type ChatSantaOffer,
} from '@/schemas/chat-santa-offer';

/**
 * Santa never types a price. It writes `{{PRICE:<exact product name>}}` and
 * the store puts in that product's own checked price, so a price can never be
 * swapped between products or invented.
 */
const PLACEHOLDER = /\{\{\s*PRICE\s*:\s*([^}]*?)\s*\}\}/gi;

const key = (name: string) => name.trim().toLowerCase();

function money(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(amount);
}

/**
 * The offer a placeholder names. An offer stores a name cut to the schema's
 * limit, so a longer full catalog name matches by that cut prefix.
 */
function offerFor(name: string, offers: ByName): ChatSantaOffer | undefined {
  const wanted = key(name);
  const exact = offers.get(wanted);
  if (exact) return exact === AMBIGUOUS ? undefined : exact;
  for (const [stored, offer] of offers) {
    if (
      stored.length >= CHAT_SANTA_MAX_NAME_LENGTH &&
      wanted.startsWith(stored)
    ) {
      return offer === AMBIGUOUS ? undefined : offer;
    }
  }
  return undefined;
}

const AMBIGUOUS = Symbol('ambiguous');
type ByName = Map<string, ChatSantaOffer | typeof AMBIGUOUS>;

/**
 * The best price per product, which is the one the cart charges. Two
 * different products under one stored name (cut to the same prefix) are
 * ambiguous: neither can fill a placeholder.
 */
function bestByName(offers: readonly ChatSantaOffer[]): ByName {
  const byName: ByName = new Map();
  for (const offer of offers) {
    const kept = byName.get(key(offer.name));
    if (kept === AMBIGUOUS) continue;
    if (kept && kept.productId !== offer.productId) {
      byName.set(key(offer.name), AMBIGUOUS);
    } else if (!kept || offer.grantedPrice < kept.grantedPrice) {
      byName.set(key(offer.name), offer);
    }
  }
  return byName;
}

export function unknownSantaPricePlaceholders(
  text: string,
  offers: readonly ChatSantaOffer[]
): string[] {
  const byName = bestByName(offers);
  return Array.from(text.matchAll(PLACEHOLDER))
    .map((match) => match[1] ?? '')
    .filter((name) => !offerFor(name, byName));
}

/** The reply with every placeholder replaced by its product's checked price. */
export function fillSantaPricePlaceholders(
  text: string,
  offers: readonly ChatSantaOffer[]
): string {
  const byName = bestByName(offers);
  return text.replace(PLACEHOLDER, (whole, name: string) => {
    const offer = offerFor(name, byName);
    return offer ? money(offer.grantedPrice, offer.currency) : whole;
  });
}
