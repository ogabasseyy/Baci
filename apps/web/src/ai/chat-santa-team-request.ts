import { getCachedSantaProductList } from '@/ai/santa-data';

/**
 * Santa may ask the store's team to look at a wish it cannot approve itself:
 *
 *   ACTION:ASK_TEAM|PRODUCT:<exact catalog name>|PRICE:<shopper's offer>
 *
 * The store checks the product and the number, then hands the chat to a person
 * with the wish in a private note. Nothing is granted by this line.
 */
const TEAM_REQUEST_SOURCE = String.raw`ACTION:ASK_TEAM\|PRODUCT:((?:(?!ACTION:).)+?)\|PRICE:\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?![\d,])(?:\s*[A-Z]{3}\b)?[.,!?;:]*`;
const TEAM_REQUEST_GLOBAL = new RegExp(TEAM_REQUEST_SOURCE, 'gi');

export type SantaTeamRequest = {
  productName: string;
  offeredPrice: number;
  catalogPrice: number;
  currency: string;
};

export function parseSantaTeamRequests(
  text: string
): { productName: string; price: number }[] {
  return Array.from(text.matchAll(TEAM_REQUEST_GLOBAL)).map((match) => ({
    productName: (match[1] ?? '').trim(),
    price: Number.parseFloat((match[2] ?? '').replace(/,/g, '')),
  }));
}

export function stripSantaTeamRequests(text: string): string {
  return text
    .replace(TEAM_REQUEST_GLOBAL, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
}

/**
 * The request as the team will read it, or null when the product is not one
 * Santa lists or the offer is not a real amount below its usual price.
 */
export async function verifySantaTeamRequest(input: {
  merchantId: string;
  priceNegotiationEnabled: boolean;
  currency: string;
  productName: string;
  price: number;
}): Promise<SantaTeamRequest | null> {
  if (!Number.isFinite(input.price) || !(input.price > 0)) return null;
  const listed = await getCachedSantaProductList(
    input.merchantId,
    input.priceNegotiationEnabled
  );
  const product = listed.find((entry) => entry.name === input.productName);
  if (!product || !(product.price > 0) || input.price >= product.price) {
    return null;
  }
  return {
    productName: product.name,
    offeredPrice: input.price,
    catalogPrice: product.price,
    currency: input.currency,
  };
}
