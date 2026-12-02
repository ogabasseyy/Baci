const cards = [
  { id: '3007', brand: 'Amazon', denomination: 5 },
  { id: '3006', brand: 'Amazon', denomination: 10 },
  { id: '2376', brand: 'Google Play', denomination: 5 },
  { id: '2379', brand: 'Google Play', denomination: 10 },
  { id: '2067', brand: 'Xbox Live', denomination: 5 },
  { id: '2068', brand: 'Xbox Live', denomination: 10 },
  { id: '2844', brand: 'PlayStation Store', denomination: 10 },
  { id: '3633', brand: 'PlayStation Store', denomination: 4 },
] as const;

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
    return cards.flatMap((card) => {
      const usdCents = (costs as Record<string, unknown>)[card.id];
      if (
        typeof usdCents !== 'number' ||
        !Number.isSafeInteger(usdCents) ||
        usdCents <= 0
      ) {
        return [];
      }
      return [{ ...card, usdCents }];
    });
  } catch {
    return [];
  }
}

const legacyProductCards = new Map([
  ['playstation-store-us-gift-card-4', '3633'],
  ['playstation-store-us-gift-card-10', '2844'],
]);

export function getGiftCardReplacement(productSlug: string) {
  const id = legacyProductCards.get(productSlug);
  return id
    ? getGiftCardPreviewCatalog().find((card) => card.id === id)
    : undefined;
}

export function getGiftCardProductPath(cardId: string) {
  for (const [slug, id] of legacyProductCards) {
    if (id === cardId) return `/gift-cards/buy/${slug}`;
  }
  return `/gift-cards?selection=${encodeURIComponent(cardId)}`;
}
