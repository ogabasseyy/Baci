export const PILOT_PRODUCT_ID = '2844';

const pilotOffers = new Map([
  [
    PILOT_PRODUCT_ID,
    {
      usdCents: 1027,
      denomination: 10,
      minKobo: 1_000_000,
      maxKobo: 3_000_000,
    },
  ],
  [
    '3633',
    { usdCents: 442, denomination: 4, minKobo: 300_000, maxKobo: 999_999 },
  ],
]);

export function getPilotGiftCardOffer(productId: string) {
  return pilotOffers.get(productId);
}
