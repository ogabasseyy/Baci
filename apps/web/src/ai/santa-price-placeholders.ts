import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';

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

/** Placeholders naming a product with no checked offer in this reply. */
export function unknownSantaPricePlaceholders(
  text: string,
  offers: readonly ChatSantaOffer[]
): string[] {
  const known = new Set(offers.map((offer) => key(offer.name)));
  return Array.from(text.matchAll(PLACEHOLDER))
    .map((match) => match[1] ?? '')
    .filter((name) => !known.has(key(name)));
}

/** The reply with every placeholder replaced by its product's checked price. */
export function fillSantaPricePlaceholders(
  text: string,
  offers: readonly ChatSantaOffer[]
): string {
  const byName = new Map(offers.map((offer) => [key(offer.name), offer]));
  return text.replace(PLACEHOLDER, (whole, name: string) => {
    const offer = byName.get(key(name));
    return offer ? money(offer.grantedPrice, offer.currency) : whole;
  });
}
