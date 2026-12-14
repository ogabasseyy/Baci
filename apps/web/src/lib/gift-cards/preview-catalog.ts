import { petrockRetailProducts } from './petrock-retail-products';

const giftCardSearch = /\bgift\s*-?\s*cards?\b/i;
const brandSearch = /\b(?:amazon|google\s+play|xbox|playstation|psn)\b/i;
const amountBefore = /(?:\$|\bUSD\s+)\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i;
const amountAfter = /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:USD|dollars?)\b/i;

export function findGiftCardPreviewMatches(query: string) {
  const brand = query
    .match(brandSearch)?.[0]
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!brand && !giftCardSearch.test(query)) return [];
  const amount =
    query.match(amountBefore)?.[1] ?? query.match(amountAfter)?.[1];
  const denomination =
    amount === undefined ? undefined : Number(amount.replaceAll(',', ''));
  const brandPrefix = brand === 'psn' ? 'playstation' : brand;
  return getGiftCardPreviewCatalog()
    .filter(
      (card) =>
        (!brandPrefix || card.brand.toLowerCase().startsWith(brandPrefix)) &&
        (denomination === undefined || card.denomination === denomination)
    )
    .map(({ id, brand: cardBrand, denomination: cardDenomination }) => ({
      id,
      brand: cardBrand,
      denomination: cardDenomination,
    }));
}

export function isGiftCardPreviewEnabled(slug: string) {
  return (
    slug === 'ogabassey' && process.env.OGABASSEY_GIFT_CARD_PREVIEW === 'true'
  );
}

export function getGiftCardPreviewCatalog() {
  try {
    const costs: unknown = JSON.parse(
      process.env.OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS || '{}'
    );
    if (costs === null || typeof costs !== 'object') return [];
    return petrockRetailProducts.flatMap(({ id, brand, denomination }) => {
      const usdCents = (costs as Record<string, unknown>)[id];
      if (
        typeof usdCents !== 'number' ||
        !Number.isSafeInteger(usdCents) ||
        usdCents <= 0
      ) {
        return [];
      }
      return [{ id, brand, denomination, usdCents }];
    });
  } catch {
    return [];
  }
}
