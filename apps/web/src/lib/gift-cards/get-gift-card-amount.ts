import type { GiftCardMarket } from './catalog-pages';
export function getGiftCardAmount(
  market: GiftCardMarket,
  amount: string | string[] | undefined
) {
  return typeof amount === 'string'
    ? market.amounts.find(([faceValue]) => String(faceValue) === amount)
    : undefined;
}
